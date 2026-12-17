/**
 * 개발용 모델 비교 페이지. 실제 앱과 같은 지시문·답 해석·결과 검사(refine)를 쓴다.
 * 결과는 window.__cmp 에도 남긴다.
 * 2026-12-16에 WebLLM을 빼서 LiteRT-LM·Chrome 내장 AI·기본 규칙만 돌린다 (예전 WebLLM 비교 코드는 git 기록 f2e61a9).
 */
import type { StepDraft } from '../src/db/ops';
import { chromeEngine } from '../src/ai/chrome';
import { makeContext } from '../src/ai/context';
import { decompose } from '../src/ai';
import { askLitert, litertEngine } from '../src/ai/litert';
import { rulesEngine } from '../src/ai/rules';
import type { DecomposeRequest, Engine } from '../src/ai/types';
import { deviceReport, webgpuStatus } from '../src/ai/webgpu';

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

/** LiteRT-LM (앱의 엔진 그대로). 받아 두지 않았으면 먼저 받는다 */
async function runLitert(label = 'LiteRT-LM Gemma 4 E2B'): Promise<RunResult> {
  const run: RunResult = { id: label, goals: [] };
  try {
    run.cachedBefore = (await litertEngine.available()).status === 'ready';
    const before = await storageMB();
    if (!run.cachedBefore) await litertEngine.download!((p) => status(`${label}: 받는 중 ${Math.round(p * 100)}%`));
    run.storageDeltaMB = Math.round((await storageMB()) - before);
    const t0 = performance.now();
    await litertEngine.warmup!();
    run.loadMs = Math.round(performance.now() - t0);
    await runVia(run, litertEngine);
  } catch (err) {
    run.error = String(err);
  }
  return run;
}

/**
 * LiteRT-LM을 저장하지 않고 주소에서 바로 올려 돌린다. 앱과 같은 설정(maxNumTokens 2048)과 askLitert()를 쓴다.
 * 파일 하나를 2,000MB까지만 저장할 수 있는 브라우저(예: Claude 앱의 브라우저 패널)에서 쓴다.
 */
async function runLitertFrom(url: string, rounds: number): Promise<void> {
  const { Engine: LiteRtEngine, loadLiteRtLm } = await import('@litert-lm/core');
  await loadLiteRtLm('https://cdn.jsdelivr.net/npm/@litert-lm/core@0.20.1/wasm/');
  status('LiteRT-LM: 불러오는 중');
  const t0 = performance.now();
  const loaded = await LiteRtEngine.create({ model: url, mainExecutorSettings: { maxNumTokens: 2048 } });
  const loadMs = Math.round(performance.now() - t0);
  const engine: Engine = {
    id: 'litert',
    label: 'LiteRT-LM',
    description: '',
    available: async () => ({ status: 'ready' }),
    decompose: async (req, signal) => (await askLitert(loaded, req, signal)).drafts,
  };
  for (let i = 1; i <= rounds; i++) {
    results.runs.push(await runVia({ id: `LiteRT-LM Gemma 4 E2B #${i}`, goals: [], ...(i === 1 ? { loadMs } : {}) }, engine));
    render();
  }
  await loaded.delete();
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
      return `<th>${r.id}<div class="meta">읽힌 답 ${ok}/${r.goals.length} · 평균 ${avg}초${r.loadMs !== undefined ? ` · 불러오기 ${Math.round(r.loadMs / 1000)}초` : ''}${r.storageDeltaMB ? ` · +${r.storageDeltaMB}MB` : ''}</div>${r.error ? `<div class="fail">${r.error}</div>` : ''}</th>`;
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

/** 같은 모델을 여러 번 돌려 답이 얼마나 달라지는지도 본다. 이름에 회차를 붙인다 */
const repeat = (n: number, one: (round: number) => Promise<RunResult>) =>
  guarded(async () => {
    for (let i = 1; i <= n; i++) {
      results.runs.push(await one(i));
      render();
    }
  });
/**
 * 쪼개기에 이미 끝낸 단계를 알려 줄 때(on)와 안 알려 줄 때(off) 비교 (2026-12-17).
 * 목표마다 큰 흐름을 한 번 받고, 그 흐름 하나하나를 두 방식으로 나눈다. 결과 검사 전의 답(askLitert)을 본다.
 */
async function runDoneFrom(url: string): Promise<void> {
  const { Engine: LiteRtEngine, loadLiteRtLm } = await import('@litert-lm/core');
  await loadLiteRtLm('https://cdn.jsdelivr.net/npm/@litert-lm/core@0.20.1/wasm/');
  status('LiteRT-LM: 불러오는 중');
  const loaded = await LiteRtEngine.create({ model: url, mainExecutorSettings: { maxNumTokens: 2048 } });
  const out: unknown[] = [];
  (window as unknown as { __done: unknown[] }).__done = out;
  const ask = async (req: DecomposeRequest) => {
    const { raw, drafts } = await askLitert(loaded, { ...req, context: await makeContext(req) }, undefined);
    return { raw, titles: drafts.map((d) => d.title) };
  };
  for (const goal of GOALS) {
    status(goal);
    const first = await ask({ kind: 'goal', goal });
    const retried = first.titles.length < 3 ? await ask({ kind: 'goal', goal, retry: true }) : undefined;
    const stages = (retried ?? first).titles;
    const splits = [];
    for (const [i, step] of stages.entries()) {
      const base = { kind: 'split' as const, goal, step, path: [] };
      const done = stages.slice(Math.max(0, i - 3), i);
      splits.push({ step, off: await ask(base), ...(done.length ? { on: await ask({ ...base, done }) } : {}) });
    }
    out.push({ goal, first, retried, splits });
  }
  await loaded.delete();
}

Object.assign(window, {
  cmpDoneFrom: (url: string) => guarded(() => runDoneFrom(url)),
  cmpLitert: (n = 1) => repeat(n, (i) => runLitert(`LiteRT-LM Gemma 4 E2B #${i}`)),
  cmpLitertFrom: (url: string, n = 1) => guarded(() => runLitertFrom(url, n)),
  cmpBaselines: () => guarded(baselines),
});

async function init() {
  const gpu = await webgpuStatus();
  results.env = { ua: navigator.userAgent, gpu, device: await deviceReport(), date: new Date().toISOString() };
  $('env').textContent = `WebGPU: ${gpu.ok ? `있음 (shader-f16 ${gpu.f16 ? '지원' : '미지원'})` : gpu.reason}`;
  $('litert').onclick = () => guarded(async () => void results.runs.push(await runLitert()));
  $('base').onclick = () => guarded(baselines);
  $('save').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' }));
    a.download = `model-compare-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
}
void init();
