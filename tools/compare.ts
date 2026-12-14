/**
 * 개발용 모델 비교 페이지. 실제 앱과 같은 지시문·답 해석·결과 검사(refine)를 쓴다.
 * 결과는 window.__cmp 에도 남긴다.
 */
import type { StepDraft } from '../src/db/ops';
import { chromeEngine } from '../src/ai/chrome';
import { decompose } from '../src/ai';
import { rulesEngine } from '../src/ai/rules';
import type { DecomposeRequest, Engine } from '../src/ai/types';
import { askModel, deleteModel, deviceReport, isModelCached, loadModel, webgpuStatus } from '../src/ai/webllm';
import { prebuiltAppConfig } from '@mlc-ai/web-llm';

const GOALS = [
  '다음 주까지 부모님 생신 선물 사기',
  '토익 900점 받기',
  '매일 20분 책 읽기',
  '여권 재발급 신청하기',
  '신발장 정리',
  '11월 20일까지 블로그 글 쓰기',
  '엑셀 함수 배우기',
  '집주인에게 보일러 수리 요청하기',
  '친구 결혼식 축사 준비',
  '동네 봉사활동 시작하기',
  // 2026-11-23 추가: 기본 규칙을 다듬을 때 쓰지 않은 목표
  '이번 주말까지 중고 노트북 팔기',
  '고양이 입양 준비하기',
  '운전면허 필기시험 합격하기',
  '이력서 고쳐서 회사 3곳 지원하기',
  '일주일 식비 5만 원으로 줄이기',
  '아침 6시에 일어나는 습관 만들기',
  '연말정산 서류 챙기기',
  '베란다 화분 분갈이하기',
  '유튜브 첫 영상 올리기',
  '기타로 노래 한 곡 치기',
];

/** 시험 요청: 목표 20개 + 메모 있는 목표, 쪼개기, 더 제안 (2026-12-14 추가) */
const CASES: DecomposeRequest[] = [
  ...GOALS.map((goal) => ({ kind: 'goal' as const, goal })),
  { kind: 'goal', goal: '토익 900점 받기', note: '지금 750점이고 평일 저녁 30분만 시간이 있다' },
  { kind: 'goal', goal: '고양이 입양 준비하기', note: '사료와 모래는 이미 샀다' },
  { kind: 'goal', goal: '유튜브 첫 영상 올리기', note: '편집 프로그램은 써 본 적 없고 휴대폰만 있다' },
  { kind: 'split', goal: '토익 900점 받기', path: [], step: '기출 문제 풀기' },
  { kind: 'split', goal: '유튜브 첫 영상 올리기', path: [], step: '영상 편집하기' },
  { kind: 'split', goal: '이력서 고쳐서 회사 3곳 지원하기', path: [], step: '이력서 고치기' },
  { kind: 'more', goal: '고양이 입양 준비하기', existing: ['입양할 곳 알아보기', '사료와 모래 사기'] },
  { kind: 'more', goal: '운전면허 필기시험 합격하기', existing: ['필기시험 문제집 앱 받기', '매일 문제 풀기', '모의고사 보기'], doneRatio: 0.7 },
];

/** 표의 행 이름 */
function labelOf(req: DecomposeRequest): string {
  const note = req.note ? ` (메모: ${req.note})` : '';
  if (req.kind === 'split') return `[쪼개기] ${req.goal} > ${req.step}`;
  if (req.kind === 'more') return `[더 제안] ${req.goal} (있음: ${req.existing.join(', ')})`;
  return req.goal + note;
}

/**
 * 2026-12-14 4차: 휴대폰(갤럭시 S23 Ultra)은 maxStorageBufferBindingSize가 128MB라 Gemma 4 E2B(192MB 필요)가 돌지 않았다.
 * 128MB 안에 드는 모델 중 휴대폰용을 고른다. Gemma 4 E2B는 PC 기준으로 함께 돌린다.
 */
const CANDIDATES = [
  { id: 'gemma-4-E2B-it-q4f16_1-MLC', checked: true },
  { id: 'gemma-2-2b-it-q4f16_1-MLC', checked: true },
  { id: 'Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC', checked: true },
  { id: 'Qwen3.5-4B-q4f16_1-MLC', checked: true },
  { id: 'Qwen3-4B-q4f16_1-MLC', checked: false },
  { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', checked: false },
  { id: 'gemma3-1b-it-q4f16_1-MLC', checked: false },
  { id: 'Qwen3.5-2B-q4f16_1-MLC', checked: false },
];

/** 휴대폰에서 흔한 WebGPU 한도 */
const PHONE_BINDING_LIMIT = 128 * 1024 * 1024;

/** 모델이 필요로 하는 것 (WebLLM 설정). 버퍼 요구가 없으면 128MB 기본값 안에 든다 */
function needsOf(id: string) {
  const rec = prebuiltAppConfig.model_list.find((m) => m.model_id === id);
  const buffer = rec?.buffer_size_required_bytes;
  return {
    vramMB: rec ? Math.round(rec.vram_required_MB ?? 0) : undefined,
    bufferMB: buffer ? Math.round(buffer / 1048576) : undefined,
    phoneOk: !buffer || buffer <= PHONE_BINDING_LIMIT,
    known: !!rec,
  };
}

interface GoalResult {
  goal: string;
  ms: number;
  ok: boolean;
  drafts: StepDraft[];
  raw?: string;
  finishReason?: string | null;
  error?: string;
}
interface RunResult {
  id: string;
  /** 휴대폰 한도(128MB) 안에 드는지, GPU 메모리 */
  phoneOk?: boolean;
  vramMB?: number;
  /** 다 돌린 뒤 받은 파일을 지웠는지 */
  deletedAfter?: boolean;
  cachedBefore?: boolean;
  loadMs?: number;
  storageDeltaMB?: number;
  error?: string;
  goals: GoalResult[];
}
const results: { env: Record<string, unknown>; runs: RunResult[]; done: boolean; busy: boolean } = {
  env: {},
  runs: [],
  done: false,
  busy: false,
};
(window as unknown as { __cmp: typeof results }).__cmp = results;

const $ = (id: string) => document.getElementById(id)!;
const status = (t: string) => {
  $('status').textContent = t;
  results.env.lastStatus = t;
};

async function storageMB(): Promise<number> {
  const e = await navigator.storage.estimate();
  return (e.usage ?? 0) / 1024 / 1024;
}


/**
 * 앱과 같은 decompose()로 모든 시험 요청을 나눈다 (목표 나누기는 길잡이 → 첫 흐름 쪼개기, 2026-12-14).
 * AI가 실패해 기본 규칙으로 넘어간 답은 "읽지 못함"으로 센다.
 */
async function runVia(run: RunResult, engine: Engine): Promise<RunResult> {
  for (const [i, c] of CASES.entries()) {
    const goal = labelOf(c);
    status(`${run.id}: ${i + 1}/${CASES.length} ${goal}`);
    const t = performance.now();
    try {
      const r = await decompose(c, undefined, { engines: [engine] });
      const ok = engine.id === 'rules' || r.origin.source === 'ai';
      run.goals.push({ goal, ms: Math.round(performance.now() - t), ok, drafts: ok ? r.drafts : [], error: r.fallbackReason });
    } catch (err) {
      run.goals.push({ goal, ms: Math.round(performance.now() - t), ok: false, drafts: [], error: String(err) });
    }
    render();
  }
  return run;
}

const runRules = () => runVia({ id: '기본 규칙', goals: [] }, rulesEngine);

async function runChrome(): Promise<RunResult> {
  const run: RunResult = { id: 'Chrome 내장 AI', goals: [] };
  const a = await chromeEngine.available();
  if (a.status !== 'ready') {
    run.error = `${a.status}: ${a.reason ?? ''}`;
    return run;
  }
  return runVia(run, chromeEngine);
}

async function runModel(id: string): Promise<RunResult> {
  const need = needsOf(id);
  const run: RunResult = { id, goals: [], phoneOk: need.phoneOk, vramMB: need.vramMB };
  try {
    run.cachedBefore = await isModelCached(id);
    const before = await storageMB();
    const t0 = performance.now();
    const model = await loadModel(id, (p, text) => status(`${id}: ${Math.round(p * 100)}% ${text}`));
    run.loadMs = Math.round(performance.now() - t0);
    run.storageDeltaMB = Math.round((await storageMB()) - before);
    const engine: Engine = {
      id: 'webllm',
      label: id,
      description: '',
      available: async () => ({ status: 'ready' }),
      decompose: async (req) => (await askModel(model, req)).drafts,
    };
    await runVia(run, engine);
    await model.unload();
  } catch (err) {
    run.error = String(err);
  }
  // 디스크를 아끼려고, 이번에 처음 받은 모델은 다 돌린 뒤 지운다 (앱에서 쓰는 Gemma 4 E2B는 남긴다)
  const cleanup = ($('cleanup') as HTMLInputElement | null)?.checked;
  if (cleanup && run.cachedBefore === false && !id.startsWith('gemma-4-E2B')) {
    await deleteModel(id).then(() => (run.deletedAfter = true)).catch(() => {});
  }
  return run;
}

function draftsHtml(list: StepDraft[]): string {
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  return `<ul>${list
    .map((d) => `<li>${esc(d.title)}${d.minutes ? ` <span class="meta">${d.minutes}분</span>` : ''}${d.children?.length ? draftsHtml(d.children) : ''}</li>`)
    .join('')}</ul>`;
}

function render() {
  const runs = results.runs;
  if (!runs.length) return;
  const head = `<tr><th>목표</th>${runs
    .map((r) => {
      const ok = r.goals.filter((g) => g.ok).length;
      const avg = r.goals.length ? Math.round(r.goals.reduce((s, g) => s + g.ms, 0) / r.goals.length / 100) / 10 : 0;
      return `<th>${r.id}${r.phoneOk === undefined ? '' : r.phoneOk ? ' 📱' : ' 💻'}<div class="meta">읽힌 답 ${ok}/${r.goals.length} · 평균 ${avg}초${r.loadMs !== undefined ? ` · 불러오기 ${Math.round(r.loadMs / 1000)}초` : ''}${r.storageDeltaMB ? ` · +${r.storageDeltaMB}MB` : ''}</div>${r.error ? `<div class="fail">${r.error}</div>` : ''}</th>`;
    })
    .join('')}</tr>`;
  const rows = CASES.map(labelOf).map((goal) => {
    const cells = runs
      .map((r) => {
        const g = r.goals.find((x) => x.goal === goal);
        if (!g) return '<td></td>';
        if (!g.ok) return `<td class="fail">읽지 못함 (${(g.ms / 1000).toFixed(1)}초)${g.error ? `<div class="meta">${g.error}</div>` : ''}</td>`;
        return `<td>${draftsHtml(g.drafts)}<div class="meta">${(g.ms / 1000).toFixed(1)}초</div></td>`;
      })
      .join('');
    return `<tr><th>${goal}</th>${cells}</tr>`;
  }).join('');
  $('out').innerHTML = `<table>${head}${rows}</table>`;
}

async function guarded(fn: () => Promise<void>) {
  if (results.busy) return;
  results.busy = true;
  results.done = false;
  try {
    await fn();
    status('끝');
  } catch (err) {
    status(`오류: ${String(err)}`);
  } finally {
    results.busy = false;
    results.done = true;
    render();
  }
}

async function baselines() {
  results.runs = results.runs.filter((r) => r.id !== '기본 규칙' && r.id !== 'Chrome 내장 AI');
  results.runs.unshift(await runRules());
  render();
  results.runs.splice(1, 0, await runChrome());
  render();
}

/** 개발 도구에서 부르기 쉽게 */
async function runModels(ids: string[]) {
  for (const id of ids) {
    results.runs = results.runs.filter((r) => r.id !== id);
    const r: RunResult = await runModel(id);
    results.runs.push(r);
    render();
  }
}
Object.assign(window, { cmpRunModels: (ids: string[]) => guarded(() => runModels(ids)), cmpBaselines: () => guarded(baselines) });

async function init() {
  const gpu = await webgpuStatus();
  results.env = { ua: navigator.userAgent, gpu, device: await deviceReport(), date: new Date().toISOString() };
  $('env').textContent = `WebGPU: ${gpu.ok ? `있음 (shader-f16 ${gpu.f16 ? '지원' : '미지원'})` : gpu.reason}`;
  for (const c of CANDIDATES) {
    const label = document.createElement('label');
    const n = needsOf(c.id);
    const note = !n.known
      ? '<span class="fail">WebLLM 목록에 없음</span>'
      : `<span class="meta">${n.phoneOk ? '📱 휴대폰 한도 안' : `💻 버퍼 ${n.bufferMB}MB 필요 (휴대폰 안 됨)`} · GPU 메모리 ${n.vramMB}MB</span>`;
    label.innerHTML = `<input type="checkbox" value="${c.id}" ${c.checked ? 'checked' : ''}/> ${c.id} ${note}`;
    $('models').append(label, document.createElement('br'));
  }
  $('run').onclick = () =>
    guarded(async () => {
      await baselines();
      const ids = [...document.querySelectorAll<HTMLInputElement>('#models input:checked')].map((i) => i.value);
      await runModels(ids);
    });
  $('base').onclick = () => guarded(baselines);
  $('save').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' }));
    a.download = `model-compare-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
}
void init();
