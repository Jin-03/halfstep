/**
 * LiteRT-LM (Google의 기기 안 AI 실행 도구, WebGPU). 사용자가 AI 설정에서 받을 때만 쓰는 선택 엔진이다.
 * [결정 2026-12-14, 휴대폰 AI] Gemma 4 E2B를 쓴다. 2026-12-16에 WebLLM을 빼서 PC에서도 받아 쓰는 AI는 이것 하나다.
 * - 휴대폰(S23 Ultra)의 GPU 버퍼 한도(128MB) 때문에 WebLLM의 Gemma는 돌지 않았지만,
 *   LiteRT-LM의 웹용 파일(-gpu.litertlm)은 같은 한도에서 돌았다 (2026-12-14 시험).
 * - 모델 파일(약 2.2GB)은 브라우저 전용 저장소(OPFS)에 받는다. 끊기면 받은 데까지 남기고 이어 받는다.
 * - 라이브러리 코드는 받기·나누기를 할 때만 불러온다(import()). Wasm 파일은 jsDelivr에서 같은 버전으로 받는다.
 * - 지시문·예시·답 해석은 다른 엔진과 같은 prompt.ts를 쓴다.
 */
import type { StepDraft } from '../db/ops';
import { HalfStepError } from '../db/ops';
import { getSetting, setSetting } from '../db/settings';
import { buildUserPrompt, exampleTurns, parseAnswer, SYSTEM_PROMPT } from './prompt';
import { EngineUnavailableError, type Availability, type DecomposeRequest, type Engine } from './types';
import { webgpuStatus } from './webgpu';

type LiteRt = typeof import('@litert-lm/core');
type LoadedEngine = import('@litert-lm/core').Engine;

/** package.json의 @litert-lm/core 버전과 같아야 한다 (Wasm 파일을 같은 버전으로 받는다) */
const LITERT_VERSION = '0.20.1';
const WASM_URL = `https://cdn.jsdelivr.net/npm/@litert-lm/core@${LITERT_VERSION}/wasm/`;
const MODEL_URI = 'hf://litert-community/gemma-4-E2B-it-litert-lm/gemma-4-E2B-it-gpu.litertlm';
/** OPFS 안 파일 이름 */
export const LITERT_FILE = 'gemma-4-E2B-it-gpu.litertlm';
/**
 * 받는(받은) 파일의 주소와 전체 크기. 이어 받을 때 같은 파일인지 확인하고, 앱을 다시 열었을 때 얼마나 받았는지 알려 주는 데 쓴다.
 * 다 받은 뒤에도 남겨 둔다: 설정 기록만 없어진 경우 다시 누르면 받지 않고 확인만 한다. 모델을 지울 때 함께 지운다.
 */
const PARTIAL_KEY = 'halfstep-litert-partial';
type DownloadRecord = { url: string; total: number };

function readRecord(): DownloadRecord | null {
  try {
    const r = JSON.parse(localStorage.getItem(PARTIAL_KEY) ?? 'null') as DownloadRecord | null;
    return r && typeof r.url === 'string' && r.total > 0 ? r : null;
  } catch {
    return null;
  }
}

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)}GB`;

/**
 * 앱을 다시 열었을 때 받아 둔 파일 상태를 설명한다 (모델을 쓸 수 없는 경우만).
 * @param saved 다 받고 확인까지 끝났다는 설정 기록
 * @param size OPFS에 있는 파일 크기 (없으면 0)
 * @param record 받기 시작할 때 남긴 전체 크기 기록
 */
export function storedReason(saved: { size: number } | null, size: number, record: { total: number } | null): string {
  if (saved) {
    if (size === 0) return MODEL_GONE;
    return `받아 둔 모델 파일이 온전하지 않아요 (${gb(size)} / ${gb(saved.size)}). "이어서 받기"를 누르면 고쳐요.`;
  }
  if (size > 0 && record && size >= record.total) {
    return '모델은 다 받았지만 확인하기 전에 앱이 닫혔어요. "이어서 받기"를 누르면 다시 받지 않고 확인만 해요.';
  }
  if (size > 0 && record) {
    return `${gb(size)} / ${gb(record.total)}까지 받다가 멈췄어요. 받는 동안 앱을 닫거나 다른 앱으로 넘어가면 휴대폰이 받기를 멈춰요. "이어서 받기"를 누르면 받은 데부터 받아요.`;
  }
  return '모델을 받은 뒤에 쓸 수 있어요.';
}

const MODEL_GONE = '받아 둔 LiteRT-LM 모델이 기기에서 지워졌어요. AI 설정에서 다시 받아 주세요.';
const IDLE_UNLOAD_MS = 10 * 60 * 1000;
const RETRIES = 4;

const abortError = () => new DOMException('멈췄어요', 'AbortError');
const shortError = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);

let lib: Promise<LiteRt> | null = null;
/** 라이브러리와 Wasm을 한 번만 불러온다 */
function loadLib(): Promise<LiteRt> {
  return (lib ??= (async () => {
    const m = await import('@litert-lm/core');
    await m.loadLiteRtLm(WASM_URL);
    return m;
  })().catch((err) => {
    lib = null;
    throw err;
  }));
}

// ───────────── 파일 (OPFS) ─────────────

const hasOpfs = () => typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;

async function fileHandle(create: boolean): Promise<FileSystemFileHandle | null> {
  if (!hasOpfs()) return null;
  try {
    return await (await navigator.storage.getDirectory()).getFileHandle(LITERT_FILE, { create });
  } catch {
    return null;
  }
}

async function storedSize(): Promise<number> {
  const h = await fileHandle(false);
  return h ? (await h.getFile()).size : 0;
}

/** 다 받아 둔 모델 파일 (크기가 맞을 때만) */
async function completeFile(): Promise<File | null> {
  const saved = await getSetting('litertModel');
  if (!saved) return null;
  const h = await fileHandle(false);
  const f = h ? await h.getFile() : null;
  return f && f.size === saved.size ? f : null;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
  });

/**
 * 모델 파일을 OPFS에 받는다. 이미 받은 부분이 있으면 그다음부터 이어 받는다(Range).
 * 네트워크가 끊기면 몇 번 다시 시도한다. 멈추면 받은 데까지 남는다.
 */
async function downloadFile(onProgress: (ratio: number) => void, signal?: AbortSignal): Promise<number> {
  const { resolveModel } = await loadLib();
  const resolved = await resolveModel(MODEL_URI, { signal });
  const url = typeof resolved.model === 'string' ? resolved.model : (resolved.model as { url: string }).url;

  // 받던 파일이 다른 판(revision)이면 처음부터 받는다
  const partial = readRecord();
  const h = await fileHandle(true);
  if (!h) throw new HalfStepError('이 브라우저는 모델 파일을 저장할 수 없어요.');
  let total = partial?.url === url ? partial.total : 0;
  if (!total) await truncate(h);

  for (let attempt = 0; ; attempt++) {
    try {
      const offset = (await h.getFile()).size;
      if (total && offset >= total) break;
      const res = await fetch(url, { signal, headers: offset ? { Range: `bytes=${offset}-` } : {} });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      // 서버가 이어 받기를 받아 주지 않으면 처음부터
      const start = res.status === 206 ? offset : 0;
      if (!total) {
        total = res.status === 206 ? Number(res.headers.get('content-range')?.split('/')[1] ?? 0) : Number(res.headers.get('content-length') ?? 0);
        localStorage.setItem(PARTIAL_KEY, JSON.stringify({ url, total }));
      }
      const w = await h.createWritable({ keepExistingData: start > 0 });
      let got = start;
      try {
        if (start > 0) await w.seek(start);
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          await w.write(value);
          got += value.length;
          if (total) onProgress(Math.min(got / total, 0.99));
        }
      } finally {
        // 닫아야 받은 데까지 저장된다 (멈췄거나 끊겼어도)
        await w.close().catch(() => {});
      }
      if (!total || got >= total) break;
    } catch (err) {
      if (signal?.aborted) throw abortError();
      if (attempt >= RETRIES) throw err;
      console.warn(`[litert] 받기 끊김, 다시 시도 ${attempt + 1}/${RETRIES}`, err);
      await sleep(2000 * (attempt + 1), signal);
    }
  }
  const size = (await h.getFile()).size;
  if (total && size !== total) throw new Error(`받은 크기가 맞지 않아요 (${size}/${total})`);
  return size;
}

async function truncate(h: FileSystemFileHandle): Promise<void> {
  const w = await h.createWritable();
  await w.close();
}

type Sentinel = { release(): Promise<void> };
type WakeLockNav = Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };

/**
 * 화면 꺼짐 막기(Screen Wake Lock). 다른 앱으로 넘어갔다 돌아오면 브라우저가 풀어 버리므로 돌아올 때 다시 건다.
 * 지원하지 않거나 거절되면 아무것도 하지 않는다.
 */
async function keepScreenOn(): Promise<{ release(): void }> {
  const nav = navigator as WakeLockNav;
  if (!nav.wakeLock || typeof document === 'undefined') return { release() {} };
  let lock: Sentinel | null = null;
  let done = false;
  const acquire = async () => {
    if (done || document.visibilityState !== 'visible') return;
    lock = await nav.wakeLock!.request('screen').catch(() => null);
  };
  const onVisible = () => void acquire();
  document.addEventListener('visibilitychange', onVisible);
  await acquire();
  return {
    release() {
      done = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    },
  };
}

// ───────────── 엔진 불러오기 ─────────────

let current: Promise<LoadedEngine> | null = null;
let downloading = false;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** 받아 둔 모델을 GPU 메모리에 올린다 (이미 올라와 있으면 그대로). 기다리던 쪽이 멈춰도 올리기는 끝까지 한다 */
function getEngine(signal?: AbortSignal): Promise<LoadedEngine> {
  if (!current) {
    const p = (async () => {
      const file = await completeFile();
      if (!file) throw new EngineUnavailableError(MODEL_GONE);
      const { Engine } = await loadLib();
      return Engine.create({ model: file, mainExecutorSettings: { maxNumTokens: 2048 } });
    })();
    current = p;
    p.catch(() => {
      if (current === p) current = null;
    });
  }
  const mine = current;
  if (!signal) return mine;
  return new Promise<LoadedEngine>((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    mine.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** 모델을 GPU 메모리에서 내린다 (받은 파일은 남는다) */
async function unload(): Promise<void> {
  clearTimeout(idleTimer);
  const c = current;
  current = null;
  if (c) await c.then((e) => e.delete()).catch(() => {});
}

function touchIdle(): void {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => void unload(), IDLE_UNLOAD_MS);
}

// ───────────── 묻기 ─────────────

type Part = { type?: string; text?: string };

/** 답 메시지에서 글자만 모은다 */
function messageText(msg: { content?: string | Part[] }): string {
  const c = msg.content;
  if (typeof c === 'string') return c;
  return (c ?? []).map((p) => (p.type === 'text' || p.type === undefined ? (p.text ?? '') : '')).join('');
}

/** 지시문 + 목표와 가까운 예시 한 쌍 + 요청으로 한 번 묻는다. 원래 답도 돌려준다 */
export async function askLitert(engine: LoadedEngine, req: DecomposeRequest, signal?: AbortSignal): Promise<{ raw: string; drafts: StepDraft[] }> {
  const ex = exampleTurns(req);
  const conv = await engine.createConversation({
    preface: {
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: ex.user },
        { role: 'assistant', content: ex.assistant },
      ],
    },
    sessionConfig: { maxOutputTokens: 600 },
  });
  const onAbort = () => conv.cancel();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw abortError();
    const reply = await conv.sendMessage(buildUserPrompt(req));
    if (signal?.aborted) throw abortError();
    const raw = messageText(reply as { content?: string | Part[] });
    return { raw, drafts: parseAnswer(raw, req) };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await conv.delete().catch(() => {});
  }
}

// ───────────── 엔진 ─────────────

export const litertEngine: Engine = {
  id: 'litert',
  label: 'LiteRT-LM (Gemma 4 E2B)',
  description: '받아 두면 인터넷 없이 기기 안에서 동작하는 AI예요. 휴대폰에서도 돼요. 처음 한 번 약 2.2GB를 받아요.',

  async available(): Promise<Availability> {
    const gpu = await webgpuStatus();
    if (!gpu.ok) return { status: 'unsupported', reason: gpu.reason };
    if (!hasOpfs()) return { status: 'unsupported', reason: '이 브라우저는 모델 파일을 저장할 수 없어요.' };
    if (downloading) return { status: 'downloading', reason: '모델을 받는 중이에요.' };
    const saved = await getSetting('litertModel');
    if (saved && (await completeFile())) return { status: 'ready' };
    return { status: 'needs-download', reason: storedReason(saved, await storedSize(), readRecord()) };
  },

  async download(onProgress, signal) {
    downloading = true;
    // 받는 동안 화면이 꺼지면 휴대폰이 받기를 멈추므로 화면을 켜 둔다 (지원하는 브라우저만)
    const wake = await keepScreenOn();
    try {
      await unload();
      await setSetting('litertModel', null);
      if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
      let size: number;
      try {
        size = await downloadFile(onProgress, signal);
      } catch (err) {
        if (signal?.aborted) throw abortError();
        console.error(err);
        throw new HalfStepError(`모델을 받지 못했어요: ${shortError(err)} 다시 누르면 받은 데부터 이어 받아요.`);
      }
      await setSetting('litertModel', { file: LITERT_FILE, size });
      // 이 기기에서 실제로 켜지는지 한 번 확인하고 메모리는 비워 둔다
      try {
        await getEngine(signal);
      } catch (err) {
        // 쓸 수 없는 모델로 두지 않는다. 받은 파일은 남겨 두어 다시 누르면 받지 않고 실행만 다시 해 본다
        await setSetting('litertModel', null);
        if (signal?.aborted) throw abortError();
        console.error(err);
        throw new HalfStepError(`모델을 받았지만 이 기기에서 실행하지 못했어요: ${shortError(err)}`);
      } finally {
        await unload();
      }
      onProgress(1);
    } finally {
      downloading = false;
      wake.release();
    }
  },

  async hasStoredFiles() {
    return (await storedSize()) > 0;
  },

  async remove() {
    await unload();
    await setSetting('litertModel', null);
    localStorage.removeItem(PARTIAL_KEY);
    if (hasOpfs()) await (await navigator.storage.getDirectory()).removeEntry(LITERT_FILE).catch(() => {});
  },

  async warmup(signal) {
    await getEngine(signal);
    touchIdle();
  },

  async decompose(req: DecomposeRequest, signal?: AbortSignal): Promise<StepDraft[]> {
    const engine = await getEngine(signal);
    try {
      return (await askLitert(engine, req, signal)).drafts;
    } finally {
      touchIdle();
    }
  },
};
