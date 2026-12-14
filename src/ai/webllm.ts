/**
 * WebLLM (브라우저 안에서 WebGPU로 도는 모델). 사용자가 AI 설정에서 받을 때만 쓰는 선택 엔진이다.
 * - 모델: Gemma 4 E2B [결정 2026-12-14, 모델 비교 결과]. 약 2.7GB, GPU 메모리 약 3.4GB.
 *   휴대폰(갤럭시 S23 Ultra)에서 받은 뒤 실행에 실패해 원인을 찾는 중 → 메모리에 올릴 때마다 진단 기록(webllmDiag)을 남긴다.
 *   (2026-11-23~12-14에는 Qwen3.5-4B. 그 모델을 받은 사용자는 다시 받을 때 옛 모델이 지워진다)
 * - WebLLM 코드는 크므로 받기·나누기를 할 때만 불러온다(import()). 받았는지는 설정(webllmModel)으로 안다.
 * - 모델은 워커에서 돈다(AI가 생각하는 동안 화면이 멈추지 않도록).
 * - 지시문·응답 형식·답 해석은 Chrome 내장 AI와 같은 prompt.ts를 쓴다.
 */
import type { StepDraft } from '../db/ops';
import { HalfStepError } from '../db/ops';
import { getSetting, setSetting, type WebllmDiag } from '../db/settings';
import { buildUserPrompt, exampleTurns, parseAnswer, responseSchema, SYSTEM_PROMPT } from './prompt';
import { EngineUnavailableError, type Availability, type DecomposeRequest, type Engine } from './types';

type WebLLM = typeof import('@mlc-ai/web-llm');
export type LoadedModel = import('@mlc-ai/web-llm').WebWorkerMLCEngine;

/** GPU가 16비트 연산(shader-f16)을 지원하면 앞의 것, 아니면 뒤의 것 */
export const WEBLLM_MODELS = { f16: 'gemma-4-E2B-it-q4f16_1-MLC', f32: 'gemma-4-E2B-it-q4f32_1-MLC' } as const;

const isCurrentModel = (id: string) => (Object.values(WEBLLM_MODELS) as string[]).includes(id);

const MODEL_GONE = '받아 둔 WebLLM 모델이 기기에서 지워졌어요. AI 설정에서 다시 받아 주세요.';

/** Gemma 4 E2B(MLC)가 한 번에 묶는 GPU 버퍼 크기. 휴대폰(128MB)은 모자라 LiteRT-LM을 쓴다 */
const NEEDED_BINDING = 201_326_592;

/** WebLLM이 쓰는 Cache Storage 이름들 */
const WEBLLM_CACHES = ['webllm/model', 'webllm/config', 'webllm/wasm'];

/** WebLLM 모델 캐시가 있는지 (Cache Storage 이름만 본다). Cache API가 없으면 있다고 본다 */
async function modelCacheExists(): Promise<boolean> {
  if (typeof caches === 'undefined') return true;
  return caches.has('webllm/model');
}

/** 마지막으로 쓴 뒤 이 시간이 지나면 모델을 GPU 메모리에서 내린다 */
const IDLE_UNLOAD_MS = 10 * 60 * 1000;

let lib: Promise<WebLLM> | null = null;
const loadLib = () => (lib ??= import('@mlc-ai/web-llm'));

const abortError = () => new DOMException('멈췄어요', 'AbortError');

// ───────────── WebGPU ─────────────

type GpuStatus = { ok: true; f16: boolean; maxBinding: number } | { ok: false; reason: string };
let gpuStatus: Promise<GpuStatus> | null = null;

/** WebGPU를 쓸 수 있는지. 없으면 이유를 돌려준다 (한 번만 확인) */
export function webgpuStatus(): Promise<GpuStatus> {
  return (gpuStatus ??= (async (): Promise<GpuStatus> => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string>; limits: { maxStorageBufferBindingSize: number } } | null> } }).gpu;
    if (!gpu) return { ok: false, reason: '이 브라우저는 WebGPU를 지원하지 않아요. 데스크톱 Chrome이나 Edge에서 쓸 수 있어요.' };
    const adapter = await gpu.requestAdapter().catch(() => null);
    if (!adapter) return { ok: false, reason: '이 기기의 GPU를 쓸 수 없어요.' };
    return { ok: true, f16: adapter.features.has('shader-f16'), maxBinding: adapter.limits.maxStorageBufferBindingSize };
  })());
}

// ───────────── 진단 기록 ─────────────

const shortError = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);

/** 기기·브라우저·GPU 정보 (진단용). 기기 밖으로 보내지 않고 화면에만 보여 준다 */
export async function deviceReport(modelId?: string): Promise<string> {
  const lines: string[] = [];
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    userAgentData?: { getHighEntropyValues(h: string[]): Promise<Record<string, unknown>> };
    gpu?: { requestAdapter(): Promise<GpuAdapterLike | null> };
  };
  try {
    const hi = await nav.userAgentData?.getHighEntropyValues(['model', 'platform', 'platformVersion', 'fullVersionList']);
    if (hi) {
      const browsers = (hi.fullVersionList as { brand: string; version: string }[] | undefined)?.map((b) => `${b.brand} ${b.version}`).join(', ');
      lines.push(`기기: ${hi.model || '?'} / ${hi.platform} ${hi.platformVersion}`, `브라우저: ${browsers}`);
    } else lines.push(`UA: ${navigator.userAgent}`);
  } catch {
    lines.push(`UA: ${navigator.userAgent}`);
  }
  lines.push(`기기 메모리(대략): ${nav.deviceMemory ?? '?'}GB`);
  try {
    const est = await navigator.storage?.estimate();
    if (est) lines.push(`저장 공간: 사용 ${mb(est.usage)} / 허용 ${mb(est.quota)}`);
  } catch { /* 없으면 넘어감 */ }
  try {
    const adapter = await nav.gpu?.requestAdapter();
    if (!adapter) lines.push('GPU: WebGPU 어댑터 없음');
    else {
      const info = adapter.info;
      if (info) lines.push(`GPU: ${[info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || '?'}`);
      lines.push(`shader-f16: ${adapter.features.has('shader-f16') ? '있음' : '없음'}`);
      const l = adapter.limits;
      lines.push(
        `maxBufferSize: ${mb(l.maxBufferSize)}`,
        `maxStorageBufferBindingSize: ${mb(l.maxStorageBufferBindingSize)}`,
        `maxComputeWorkgroupStorageSize: ${l.maxComputeWorkgroupStorageSize}`,
        `maxStorageBuffersPerShaderStage: ${l.maxStorageBuffersPerShaderStage}`,
        `maxComputeInvocationsPerWorkgroup: ${l.maxComputeInvocationsPerWorkgroup}`,
      );
    }
  } catch (err) {
    lines.push(`GPU 정보 읽기 실패: ${shortError(err)}`);
  }
  if (modelId) {
    lines.push(`모델: ${modelId}`);
    try {
      const rec = (await loadLib()).prebuiltAppConfig.model_list.find((m) => m.model_id === modelId);
      if (rec) lines.push(`모델이 필요로 하는 것: GPU 메모리 ${Math.round(rec.vram_required_MB ?? 0)}MB, 버퍼 ${mb(rec.buffer_size_required_bytes)}${rec.required_features?.length ? `, 기능 ${rec.required_features.join(',')}` : ''}`);
    } catch { /* 없으면 넘어감 */ }
  }
  return lines.join('\n');
}

interface GpuAdapterLike {
  features: Set<string>;
  limits: Record<string, number>;
  info?: { vendor?: string; architecture?: string; device?: string; description?: string };
}

const mb = (n?: number) => (typeof n === 'number' ? `${Math.round(n / 1024 / 1024)}MB` : '?');

/**
 * 모델을 메모리에 올리는 동안의 기록. 시작할 때 running으로 저장해 두므로,
 * 도중에 휴대폰이 탭을 끝내 페이지가 다시 시작되면 running이 남아 그 사실을 알 수 있다.
 */
function startDiag(modelId: string) {
  let diag: WebllmDiag = { status: 'running', at: Date.now(), modelId, progress: '', device: '' };
  let lastSave = 0;
  let dropped = false;
  const save = () => (dropped ? Promise.resolve() : setSetting('webllmDiag', diag).catch(() => {}));
  void deviceReport(modelId).then((device) => {
    diag = { ...diag, device };
    void save();
  });
  return {
    progress(text: string) {
      diag = { ...diag, progress: text };
      // 너무 자주 저장하지 않는다 (1초에 한 번)
      if (Date.now() - lastSave > 1000) {
        lastSave = Date.now();
        void save();
      }
    },
    end(result: 'ok' | 'failed' | 'aborted', err?: unknown) {
      if (result === 'aborted') {
        dropped = true;
        return void setSetting('webllmDiag', null).catch(() => {});
      }
      const stack = err instanceof Error && err.stack ? `\n${err.stack.split('\n').slice(0, 4).join('\n')}` : '';
      diag = { ...diag, status: result, ...(err !== undefined ? { error: shortError(err) + stack } : {}) };
      void save();
    },
  };
}

// ───────────── 모델 받기·불러오기 ─────────────

/** 모델이 이미 받아져 있는지 (WebLLM 코드를 불러온다) */
export async function isModelCached(modelId: string): Promise<boolean> {
  const w = await loadLib();
  return w.hasModelInCache(modelId);
}

/**
 * 모델을 (필요하면 받아서) GPU에 올린다. 진행률은 0~1.
 * 처음이면 받기, 그다음부터는 기기에 저장된 파일에서 불러오기만 한다.
 * signal로 멈추면 워커를 끝내고 AbortError를 던진다 (받던 파일은 남아 다음에 이어 받는다).
 */
export async function loadModel(
  modelId: string,
  onProgress?: (ratio: number, text: string) => void,
  signal?: AbortSignal,
): Promise<LoadedModel> {
  const w = await loadLib();
  if (signal?.aborted) throw abortError();
  const worker = new Worker(new URL('./webllm.worker.ts', import.meta.url), { type: 'module' });
  const created = w.CreateWebWorkerMLCEngine(worker, modelId, {
    initProgressCallback: (p) => onProgress?.(p.progress, p.text),
  });
  if (!signal) return created;
  return new Promise<LoadedModel>((resolve, reject) => {
    const onAbort = () => {
      worker.terminate();
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    created.then(
      (m) => {
        signal.removeEventListener('abort', onAbort);
        resolve(m);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        worker.terminate();
        reject(e);
      },
    );
  });
}

/** 받아 둔 모델 지우기 */
export async function deleteModel(modelId: string): Promise<void> {
  const w = await loadLib();
  await w.deleteModelAllInfoInCache(modelId);
}

// ───────────── 묻기 ─────────────

/** 모델이 낸 원래 답과, 그 답을 단계로 읽은 결과 */
export interface WebllmAnswer {
  raw: string;
  drafts: StepDraft[];
  finishReason: string | null;
}

/** 지시문 + 목표와 가까운 예시 한 쌍 + 요청으로 한 번 묻는다 */
export async function askModel(model: LoadedModel, req: DecomposeRequest, signal?: AbortSignal): Promise<WebllmAnswer> {
  const ex = exampleTurns(req);
  const onAbort = () => model.interruptGenerate();
  signal?.addEventListener('abort', onAbort);
  try {
    await model.resetChat();
    const reply = await model.chat.completions.create({
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: ex.user },
        { role: 'assistant', content: ex.assistant },
        { role: 'user', content: buildUserPrompt(req) },
      ],
      response_format: { type: 'json_object', schema: JSON.stringify(responseSchema(req)) },
      temperature: 0.3,
      max_tokens: 600,
      // Qwen3 계열의 "생각하기"를 끈다 (답이 늦어지고 형식이 깨지기 쉬움)
      extra_body: { enable_thinking: false },
    });
    if (signal?.aborted) throw abortError();
    const choice = reply.choices[0];
    const raw = choice?.message.content ?? '';
    return { raw, drafts: parseAnswer(raw, req), finishReason: choice?.finish_reason ?? null };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

// ───────────── 엔진 ─────────────

/** 지금 메모리에 올라와 있거나 올리는 중인 모델 */
let current: { id: string; model: Promise<LoadedModel>; ctrl: AbortController } | null = null;
let downloading = false;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** 받아 둔 모델을 메모리에 올린다 (이미 올라와 있으면 그대로) */
function getModel(id: string, onProgress?: (ratio: number) => void, signal?: AbortSignal): Promise<LoadedModel> {
  if (!current || current.id !== id) {
    void unload();
    const ctrl = new AbortController();
    const diag = startDiag(id);
    const model = loadModel(id, (r, text) => { onProgress?.(r); diag.progress(text); }, ctrl.signal);
    current = { id, model, ctrl };
    model.then(() => diag.end('ok'), (err) => diag.end(ctrl.signal.aborted ? 'aborted' : 'failed', err));
    model.catch(() => {
      if (current?.model === model) current = null;
    });
  }
  const mine = current;
  if (!signal) return mine.model;
  // 기다리던 쪽이 멈추면 불러오기도 멈춘다 (다음에는 기기에 저장된 파일에서 다시 불러온다)
  return new Promise<LoadedModel>((resolve, reject) => {
    const onAbort = () => {
      mine.ctrl.abort();
      reject(abortError());
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    mine.model.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** 모델을 GPU 메모리에서 내린다 (받은 파일은 남는다) */
async function unload(): Promise<void> {
  clearTimeout(idleTimer);
  const c = current;
  current = null;
  if (!c) return;
  c.ctrl.abort();
  await c.model.then((m) => m.unload()).catch(() => {});
}

function touchIdle(): void {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => void unload(), IDLE_UNLOAD_MS);
}

async function pickModelId(): Promise<string> {
  const gpu = await webgpuStatus();
  return gpu.ok && gpu.f16 ? WEBLLM_MODELS.f16 : WEBLLM_MODELS.f32;
}

export const webllmEngine: Engine = {
  id: 'webllm',
  label: 'WebLLM (Gemma 4 E2B)',
  description: '받아 두면 인터넷 없이 기기 안에서 동작하는 AI예요. PC 권장, 처음 한 번 약 2.7GB를 받아요.',

  async available(): Promise<Availability> {
    const gpu = await webgpuStatus();
    if (!gpu.ok) return { status: 'unsupported', reason: gpu.reason };
    if (gpu.maxBinding < NEEDED_BINDING) return { status: 'unsupported', reason: '이 기기는 GPU 한도가 작아 쓸 수 없어요. LiteRT-LM을 써 주세요.' };
    if (downloading) return { status: 'downloading', reason: '모델을 받는 중이에요.' };
    const saved = await getSetting('webllmModel');
    // 브라우저가 저장 공간을 정리하거나 사용자가 사이트 데이터를 지우면 모델이 사라질 수 있다.
    // 그때 "받아 둠"으로 보고 나누면 2.7GB를 몰래 다시 받게 되므로, 캐시가 있는지 가볍게 본다 (WebLLM 코드는 불러오지 않음).
    if (saved && isCurrentModel(saved) && !(await modelCacheExists())) {
      return { status: 'needs-download', reason: MODEL_GONE };
    }
    if (saved && isCurrentModel(saved)) return { status: 'ready' };
    if (saved) return { status: 'needs-download', reason: '더 나은 모델로 바뀌었어요. 다시 받으면 예전 모델은 지워져요.' };
    return { status: 'needs-download', reason: '모델을 받은 뒤에 쓸 수 있어요.' };
  },

  async download(onProgress, signal) {
    const id = await pickModelId();
    const old = await getSetting('webllmModel');
    downloading = true;
    try {
      // 예전 모델(Qwen3.5-4B)이 남아 있으면 먼저 지운다 (두 모델을 함께 두면 5GB가 넘는다)
      if (old && old !== id) {
        await unload();
        await deleteModel(old);
        await setSetting('webllmModel', null);
      }
      try {
        await getModel(id, onProgress, signal);
      } catch (err) {
        if (signal?.aborted) throw err;
        // 받기나 GPU 메모리에 올리기에 실패. 자세한 내용은 진단 기록(webllmDiag)에 남는다.
        console.error(err);
        throw new HalfStepError(`모델을 실행하지 못했어요: ${shortError(err)} 아래 “진단 정보”를 확인해 주세요.`);
      }
      await setSetting('webllmModel', id);
      // 받기만 하고 GPU 메모리는 비워 둔다. 처음 나눌 때 다시 올린다(몇 초).
      await unload();
    } finally {
      downloading = false;
    }
  },

  async hasStoredFiles() {
    if (typeof caches === 'undefined') return false;
    return (await Promise.all(WEBLLM_CACHES.map((n) => caches.has(n)))).some(Boolean);
  },

  async remove() {
    const id = (await getSetting('webllmModel')) ?? (await pickModelId());
    await unload();
    // WebLLM 코드를 불러오지 못해도(오프라인 등) 아래에서 캐시를 직접 지우므로 실패해도 넘어간다
    await deleteModel(id).catch((err) => console.warn('[webllm] deleteModel 실패, 캐시를 직접 지움', err));
    await setSetting('webllmModel', null);
    // 받다가 실패했거나 다른 버전(f16·f32)이 남았을 수 있으므로 WebLLM 캐시를 모두 지운다 (WebLLM은 모델 하나만 쓴다)
    if (typeof caches !== 'undefined') await Promise.all(WEBLLM_CACHES.map((n) => caches.delete(n)));
  },

  async warmup(signal) {
    const id = await getSetting('webllmModel');
    if (!id) throw new Error('WebLLM 모델을 받지 않았어요.');
    // 메모리에 올리기 전에 실제로 받아져 있는지 본다. 없으면 몰래 받지 않고 기본 규칙으로 넘어간다.
    if (current?.id !== id && !(await isModelCached(id))) throw new EngineUnavailableError(MODEL_GONE);
    await getModel(id, undefined, signal);
    touchIdle();
  },

  async decompose(req: DecomposeRequest, signal?: AbortSignal): Promise<StepDraft[]> {
    const id = await getSetting('webllmModel');
    if (!id || !isCurrentModel(id)) throw new Error('WebLLM 모델을 받지 않았어요.');
    const model = await getModel(id, undefined, signal);
    try {
      return (await askModel(model, req, signal)).drafts;
    } finally {
      touchIdle();
    }
  },
};
