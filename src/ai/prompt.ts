/**
 * 모든 AI 엔진(Chrome 내장 AI, LiteRT-LM)이 함께 쓰는 지시문과 답변 해석.
 *
 * 작은 모델의 부담을 줄이려고 AI에게는 단계 "제목"만 받는다(최대 2단계 깊이).
 * 예상 시간은 estimateMinutes()로 규칙에 따라 채운다.
 */
import type { StepDraft } from '../db/ops';
import { parseOutline, splitTitleMinutes } from '../model/outline';
import { analysisParts, describeAnalysis } from './analyze';
import { DEFAULT_EXAMPLE } from './context';
import { MORE_EXAMPLE, SPLIT_EXAMPLE } from './examples';
import { roundTo5 } from './rules';
import type { DecomposeRequest } from './types';

export const LIMITS = {
  /** 최상위 단계 최대 수 */
  top: 8,
  /** 하위 단계 최대 수 */
  children: 5,
  /** 제목 최대 길이 */
  title: 60,
} as const;

// ───────────── 지시문 ─────────────

export const SYSTEM_PROMPT = `너는 큰 목표를 지금 바로 실행할 수 있는 작은 행동으로 나누는 도우미다.
규칙:
- 한국어로 답한다.
- 각 단계는 "참고할 글 찾기"처럼 동사로 끝나는 짧은 행동이다. 20자 이내.
- 첫 단계는 지금 바로 시작할 수 있는 것이다. 시험이나 자격증처럼 큰 목표도 첫 단계는 작게 시작한다.
- 단계에는 이 목표의 대상(물건, 사람, 과목 이름)을 넣어 구체적으로 쓴다.
- 목표를 이루려는 사람 본인이 할 행동만 적는다.
- 목표 문장을 그대로 단계로 쓰지 않는다.
- 추상적인 말("열심히 하기", "노력하기")은 쓰지 않는다.
- 단계에 개수를 붙이지 않는다("자료 3개 찾기"가 아니라 "자료 찾기"). 목표에 나온 숫자는 써도 된다.
- 예시는 다른 목표의 답이다. 예시의 단계를 옮기지 말고 이 목표에 맞게 새로 쓴다.
- 순서대로 실행할 수 있게 적는다.
- 키보드로 바로 칠 수 없는 특수 기호와 이모지를 쓰지 않는다. 여러 개를 적을 때는 쉼표나 "와", "과"를 쓴다.
- JSON만 출력한다. 설명, 머리말, 코드 블록 표시는 쓰지 않는다.
형식: {"steps":[{"title":"단계"}]}`;

/** 예전 고정 예시. 지금은 AI에게 보여 주지 않고, 답이 이 예시를 베꼈는지 확인할 때만 쓴다 (copiesExample) */
export const FEW_SHOT = {
  user: '목표: 방 정리하기\n3~7개 단계로 나눠라. 큰 단계에만 substeps를 2~4개 붙여라.',
  assistant: JSON.stringify({
    steps: [
      { title: '쓰레기봉투 준비하기' },
      { title: '눈에 보이는 쓰레기 버리기' },
      { title: '구역별로 정리하기', substeps: ['책상 위 치우기', '옷 개서 넣기', '바닥 물건 제자리에 두기'] },
      { title: '안 쓰는 물건 모으기' },
      { title: '바닥 닦기' },
    ],
  }),
};

/** 규칙이 목표에서 읽어 낸 정보 한 줄 (없으면 빈 배열) */
function analysisLines(req: DecomposeRequest): string[] {
  const a = req.context?.analysis;
  if (!a) return [];
  const info = describeAnalysis(a);
  return [`종류: ${a.typeLabel}${info ? `, ${info}` : ''}`];
}

/** 메모가 길면 앞부분만 (작은 모델이 지시보다 메모에 끌려가지 않게) */
const NOTE_MAX = 200;

/** 사용자가 목표에 적은 메모와 그 메모를 따르라는 지시 (메모가 없으면 빈 배열) */
function noteLines(req: DecomposeRequest): string[] {
  const note = req.note?.replace(/\s+/g, ' ').trim();
  if (!note) return [];
  return [
    `메모: ${note.length > NOTE_MAX ? `${note.slice(0, NOTE_MAX)}...` : note}`,
    '메모에 이미 했다고 적힌 일은 단계로 넣지 말고, 메모의 조건(시간, 상황)에 맞춰라.',
  ];
}

/** 다시 물을 때 덧붙이는 지시. 작은 모델은 같은 질문에 같은 답을 하므로 질문을 조금 바꾼다 (2026-12-17) */
const RETRY_LINES = {
  goal: '처음부터 목표를 이룰 때까지 단계를 4개 적어라. 한글로만 적어라.',
  split: '서로 다른 행동을 3개 적어라. 한글로만 적어라.',
  more: '한글로만 적어라.',
} as const;

export function buildUserPrompt(req: DecomposeRequest): string {
  const text = basePrompt(req);
  return req.retry ? `${text}\n${RETRY_LINES[req.kind]}` : text;
}

function basePrompt(req: DecomposeRequest): string {
  switch (req.kind) {
    case 'goal':
      return [
        `목표: ${req.goal}`,
        ...noteLines(req),
        ...analysisLines(req),
        '이 목표를 이루는 큰 흐름을 3~5개 단계로 적어라. 대략적인 길잡이면 된다.' +
          (req.context?.analysis.deadline ? ' 마감에 맞춰 일정을 정하는 단계를 넣어라.' : ''),
      ].join('\n');
    case 'split':
      return [
        `목표: ${req.goal}`,
        ...noteLines(req),
        // 끝낸 단계만 알려 준다. 다음 단계까지 알려 주며 "넣지 마라"고 하면 오히려 끌어온다 (2026-12-17 비교)
        ...(req.done?.length ? [`이미 끝낸 단계: ${req.done.join(', ')}`] : []),
        `나눌 단계: ${[...req.path, req.step].join(' > ')}`,
        '이 단계 하나를 3~5개의 더 작은 행동으로 나눠라. 첫 행동은 5~15분 안에 끝나는, 지금 바로 할 수 있는 것으로 써라.',
      ].join('\n');
    case 'more':
      return [
        `목표: ${req.goal}`,
        ...noteLines(req),
        ...analysisLines(req),
        ...((req.doneRatio ?? 0) >= 0.6 ? ['거의 끝나 가는 목표다. 마무리와 점검 단계를 우선 제안하라.'] : []),
        '이미 있는 단계:',
        ...req.existing.slice(0, 30).map((t) => `- ${t}`),
        '목표를 마치는 데 빠진 단계를 2~3개만 제안하라. 이미 있는 단계와 겹치면 안 된다. substeps는 쓰지 마라.',
      ].join('\n');
  }
}

/**
 * 지시문 뒤에 보여 줄 예시 한 쌍(질문, 답). 요청 종류와 같은 종류의 예시를 쓴다:
 * 목표 나누기는 목표와 가까운 유형 예시(decompose()가 만든 것), 쪼개기·더 제안은 각자의 예시.
 */
export function exampleTurns(req: DecomposeRequest): { user: string; assistant: string } {
  if (req.kind === 'split') {
    // 목표와 같은 유형의 예시가 있으면 그 예시의 첫 흐름 나누기를, 없으면 기본 쪼개기 예시를 쓴다
    const ex = req.context?.example;
    const e = ex?.split ? { goal: ex.goal, ...ex.split } : SPLIT_EXAMPLE;
    return {
      user: buildUserPrompt({ kind: 'split', goal: e.goal, path: [], step: e.step }),
      assistant: JSON.stringify({ steps: e.steps.map((title) => ({ title })) }),
    };
  }
  if (req.kind === 'more') {
    const e = MORE_EXAMPLE;
    return {
      user: buildUserPrompt({ kind: 'more', goal: e.goal, existing: e.existing }),
      assistant: JSON.stringify({ steps: e.steps.map((title) => ({ title })) }),
    };
  }
  const ex = req.context?.example ?? DEFAULT_EXAMPLE;
  return { user: buildUserPrompt({ kind: 'goal', goal: ex.goal }), assistant: ex.answer };
}

/**
 * 응답 형식을 강제할 수 있는 엔진용 JSON 스키마. 모든 요청이 하위 단계 없는 목록이다
 * (목표 나누기는 길잡이만 받고, 첫 흐름은 decompose()가 쪼개기로 따로 묻는다).
 */
export function responseSchema(req: DecomposeRequest): Record<string, unknown> {
  const item = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] };
  return {
    type: 'object',
    properties: { steps: { type: 'array', items: item, minItems: 1, maxItems: req.kind === 'goal' ? 6 : 5 } },
    required: ['steps'],
  };
}

// ───────────── 답변 해석 ─────────────

/**
 * 끝이 잘린 JSON을 마지막으로 완성된 요소까지 살리고 괄호를 닫는다.
 * 예: '{"steps":[{"title":"a"},{"title":"b' → '{"steps":[{"title":"a"}]}'
 */
export function repairJson(text: string): string | null {
  const stack: string[] = [];
  let inString = false;
  let escape = false;
  let safeEnd = -1;
  let safeStack: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') {
        inString = false;
        // 배열 안의 문자열 하나가 끝났으면 그 자리까지는 안전하다.
        if (stack.at(-1) === '[') {
          safeEnd = i + 1;
          safeStack = [...stack];
        }
      }
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      stack.pop();
      safeEnd = i + 1;
      safeStack = [...stack];
      if (stack.length === 0) return text.slice(0, i + 1);
    }
  }
  if (safeEnd < 0) return null;
  const closing = safeStack
    .reverse()
    .map((c) => (c === '{' ? '}' : ']'))
    .join('');
  return text.slice(0, safeEnd).replace(/,\s*$/, '') + closing;
}

function extractJson(text: string): unknown {
  const body = text.replace(/```(?:json)?/gi, '');
  const start = body.search(/[[{]/);
  if (start < 0) return undefined;
  const candidate = body.slice(start);
  for (const t of [candidate, repairJson(candidate)]) {
    if (!t) continue;
    try {
      return JSON.parse(t);
    } catch {
      // 다음 후보로
    }
  }
  return undefined;
}

const TITLE_KEYS = ['title', 'name', 'step', 'task', 'text', '제목', '단계', '이름'];
const CHILD_KEYS = ['substeps', 'subSteps', 'sub_steps', 'children', 'steps', 'subtasks', '하위', '하위단계', '하위 단계'];
const LIST_KEYS = ['steps', 'tasks', 'items', '단계', '단계들'];

function toDrafts(value: unknown, depth: number): StepDraft[] {
  if (!Array.isArray(value)) return [];
  const out: StepDraft[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      out.push({ title: item });
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const titleKey = TITLE_KEYS.find((k) => typeof obj[k] === 'string');
      if (!titleKey) continue;
      const draft: StepDraft = { title: obj[titleKey] as string };
      const childKey = depth === 0 ? CHILD_KEYS.find((k) => Array.isArray(obj[k])) : undefined;
      if (childKey) {
        const children = toDrafts(obj[childKey], depth + 1);
        if (children.length) draft.children = children;
      }
      out.push(draft);
    }
  }
  return out;
}

function fromParsed(value: unknown): StepDraft[] {
  if (Array.isArray(value)) return toDrafts(value, 0);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const key = LIST_KEYS.find((k) => Array.isArray(obj[k]));
    if (key) return toDrafts(obj[key], 0);
  }
  return [];
}

const LIST_MARK = /^\s*(?:[-*•·]|\d{1,2}\s*[.)]|\d+\s*단계\s*[:.)-]|(?:step|단계)\s*\d+\s*[:.)-])\s*/i;

/**
 * JSON이 아닐 때: 번호·글머리표 목록으로 읽는다.
 * 목록 표시가 있는 줄이 2개 이상이면 표시 없는 줄(머리말·맺음말)은 버린다.
 */
function fromText(text: string): StepDraft[] {
  let lines = text
    .replace(/```\w*/g, '')
    .split(/\r?\n/)
    .filter((l) => {
      const t = l.trim();
      if (!t || /^[[{]/.test(t)) return false;
      if (/[:：]$/.test(t)) return false; // "다음은 단계입니다:" 같은 머리말
      const body = t.replace(LIST_MARK, '');
      if (body.length > 50 || /[.!?。]\s+\S/.test(body)) return false; // 설명 문장
      return true;
    });
  if (lines.filter((l) => LIST_MARK.test(l)).length >= 2) lines = lines.filter((l) => LIST_MARK.test(l));
  return parseOutline(lines.map((l) => l.replace(/\*\*/g, '')).join('\n'));
}

const PREFIX = /^(?:(?:step|단계)\s*\d+\s*[:.)-]|\d+\s*단계\s*[:.)-]|\d{1,2}\s*[.)]|[-*•·]|\[\s?\]|#+\s)\s*/i;
/** 제목 전체를 감싼 따옴표 */
const WRAPPED = /^(["'])([^"']*)\1$/;
const TRAILING = /[.!~,\s]+$/;

/**
 * 키보드로 바로 칠 수 있는 기호만 남긴다 [결정 2026-12-16]. 지시문에서 쓰지 말라고 하지만 작은 모델은 어길 수 있다.
 * 뜻이 있는 것은 비슷한 키보드 글자로 바꾸고(가운뎃점과 화살표는 쉼표, 줄표는 -, 굽은 따옴표는 곧은 따옴표), 나머지(별, 네모, 이모지)는 지운다.
 */
function keyboardOnly(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)) // 전각 문자
    .replace(/[\u3371-\u33DF]/g, (c) => c.normalize('NFKC')) // ㎏, ㎝
    .replace(/[℃°]/g, '도')
    .replace(/×/g, 'x')
    .replace(/…/g, '...')
    .replace(/。/g, '.')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[“”„]/g, '"')
    .replace(/[‘’‚「」『』【】《》〈〉]/g, "'")
    .replace(/\s*[·・ㆍ\u2190-\u21FF\u2794-\u27BE\u25B6\u25BA]\uFE0F?\s*/g, ', ')
    .replace(/\d\uFE0F?\u20E3|[\u2460-\u24FF\u2776-\u2793\uFE0F\u20E3]/g, '') // 네모 숫자, 동그라미 숫자
    .replace(/[^\x20-\x7E₩\p{L}\p{M}\p{N}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+/, '');
}

export function cleanTitle(raw: string): string {
  let t = keyboardOnly(raw.replace(/\*\*/g, '').replace(/\s+/g, ' '));
  // 표시, 기호, 따옴표, 마침표가 겹쳐 있을 수 있으므로 바뀌지 않을 때까지 반복
  for (let i = 0; i < 4; i++) {
    const before = t;
    t = t.replace(PREFIX, '').replace(TRAILING, '').replace(WRAPPED, '$2').trim();
    if (t === before) break;
  }
  // 짝이 안 맞는 따옴표는 지운다
  if ((t.match(/"/g)?.length ?? 0) % 2) t = t.replace(/"/g, '');
  if (t.length > LIMITS.title) t = t.slice(0, LIMITS.title).trim();
  return t;
}

function normalize(drafts: StepDraft[], limit: number, flat: boolean): StepDraft[] {
  const seen = new Set<string>();
  const out: StepDraft[] = [];
  for (const d of drafts) {
    const title = cleanTitle(d.title);
    const key = title.replace(/\s/g, '');
    if (!title || seen.has(key)) continue;
    seen.add(key);
    const children = !flat && d.children ? normalize(d.children, LIMITS.children, true) : [];
    // 하위 단계가 하나뿐이면 나눌 의미가 없으므로 버린다.
    out.push(children.length >= 2 ? { title, children } : { title });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * AI 답변 → 단계 초안(제목만). 읽을 수 없으면 빈 배열.
 * @param flat true면 하위 단계를 버린다 (쪼개기·더 제안)
 */
export function parseSteps(text: string, flat = false): StepDraft[] {
  const parsed = extractJson(text);
  // JSON으로 읽혔다면 그 내용만 믿는다 (단계가 없으면 빈 결과)
  const drafts = parsed !== undefined ? fromParsed(parsed) : fromText(text);
  return normalize(drafts, LIMITS.top, flat);
}

/** 지시문 속 형식 예시의 자리표시 제목 */
const PLACEHOLDER_TITLES = new Set(['단계', '하위 단계', '하위단계', 'title', 'step']);

/**
 * 모델이 지시문을 그대로 되돌려 준 답인지.
 * (작은 모델이 가끔 그러고, 모델이 없는 Chromium은 항상 입력을 되돌려 준다)
 */
export function isEcho(text: string): boolean {
  return (
    text.includes('작은 행동으로 나누는 도우미') ||
    text.includes('JSON만 출력한다') ||
    /echoing back the input/i.test(text)
  );
}

/** AI 답변 → 예상 시간까지 채운 단계. 쓸 수 없는 답이면 빈 배열 (호출하는 쪽이 기본 규칙으로 넘어감) */
export function parseAnswer(text: string, req: DecomposeRequest): StepDraft[] {
  if (isEcho(text)) return [];
  let drafts = parseSteps(text, true);
  // 더 제안: 이미 있는 단계를 다시 내놓으면 뺀다
  if (req.kind === 'more') {
    const have = new Set(req.existing.map(plain));
    drafts = drafts.filter((d) => !have.has(plain(d.title)));
  }
  drafts = dropLeaks(drafts, req);
  if (drafts.length === 0 || drafts.every((d) => PLACEHOLDER_TITLES.has(d.title.toLowerCase()))) return [];
  if (copiesExample(drafts, req)) return [];
  return withMinutes(drafts, req);
}

/** 비교용: 글자와 숫자만 (C++와 C#은 구분되게 +와 #은 남긴다) */
const plain = (s: string) => s.replace(/[^\p{L}\p{N}+#]/gu, '');
const squash = (s: string) => plain(s).replace(/하기$/, '');

/** 지시문 문구가 단계로 새어 나온 것 */
const INSTRUCTION_LEAK = /3~7개|3~5개|2~4개|substeps|나눠라|제안하라|적어라|한글로만|길잡이|큰 흐름|이미 끝낸 단계|나눌 단계|종류:|메모에 이미|메모의 조건/i;

/**
 * 단계로 쓸 수 없는 것을 뺀다 (하위 단계도):
 * 지시문·분석 줄을 그대로 옮긴 것("사기, 고르기, 대상 ...", "마감 다음 주 …"), 목표를 그대로 다시 쓴 것,
 * 사용자가 쓰지 않은 한자가 섞인 것("첫 영상素材 불러오기").
 */
function dropLeaks(drafts: StepDraft[], req: DecomposeRequest): StepDraft[] {
  const a = req.context?.analysis;
  const pieces = a ? [a.typeLabel, ...analysisParts(a)].map(keyboardOnly).filter((p) => p.length >= 5) : [];
  const goal = squash(req.goal);
  const own = [req.goal, req.note ?? '', ...(req.kind === 'split' ? [req.step, ...req.path, ...(req.done ?? [])] : []), ...(req.kind === 'more' ? req.existing : [])].join('');
  const strayHanja = (t: string) => (t.match(/\p{Script=Han}/gu) ?? []).some((c) => !own.includes(c));
  // 쪼개기: 이미 끝낸 단계를 그대로 옮긴 것
  const finished = req.kind === 'split' ? (req.done ?? []).map(squash) : [];
  const bad = (t: string) => strayHanja(t) || finished.includes(squash(t)) || INSTRUCTION_LEAK.test(t) || pieces.some((p) => t.includes(p)) || squash(t) === goal;
  const walk = (list: StepDraft[]): StepDraft[] =>
    list
      .filter((d) => !bad(d.title))
      .map((d) => {
        if (!d.children) return d;
        const children = walk(d.children);
        return children.length ? { ...d, children } : { title: d.title };
      });
  return walk(drafts);
}

/**
 * 예시 답을 베꼈는지: 최상위 단계 절반 이상이 예시 단계와 같거나 예시 단계를 품고 있다("집 근처 쓰레기 버리기").
 * 예시가 이 목표와 같은 목표면 그 예시는 따지지 않는다.
 */
function copiesExample(drafts: StepDraft[], req: DecomposeRequest): boolean {
  if (req.kind !== 'goal' || drafts.length < 2) return false;
  const ex = req.context?.example ?? DEFAULT_EXAMPLE;
  const goal = squash(req.goal);
  const sameGoal = (g: string) => goal.includes(squash(g)) || squash(g).includes(goal);
  // 지금 보여 준 예시와 예전 고정 예시(방 정리). 예시가 이 목표와 같은 목표면 따지지 않는다.
  const exTitles = [ex, { goal: '방 정리하기', answer: FEW_SHOT.assistant }]
    .filter((e) => !sameGoal(e.goal))
    .flatMap((e) => (JSON.parse(e.answer) as { steps: { title: string }[] }).steps.map((x) => squash(x.title)))
    .filter((t) => t.length >= 4);
  const hits = drafts.filter((d) => {
    const t = squash(d.title);
    return exTitles.some((e) => t === e || t.includes(e));
  }).length;
  return hits * 2 >= drafts.length;
}

// ───────────── 예상 시간 (규칙) ─────────────

/** [키워드, 분]. 더 긴 키워드가 먼저 맞도록 정렬해서 쓴다 */
const MINUTE_RULES: [string, number][] = [
  ['정하기', 5], ['적기', 10], ['적어', 10], ['확인', 5], ['연락', 5], ['신청', 15], ['예약', 15],
  ['고르기', 10], ['꺼내', 5], ['버리기', 10], ['준비하기', 10], ['메모', 10], ['목록', 15], ['계획', 20],
  ['찾기', 20], ['조사', 30], ['검색', 15], ['읽기', 30], ['보기', 20], ['듣기', 20],
  ['쓰기', 30], ['작성', 30], ['만들기', 30], ['그리기', 30], ['고치기', 20], ['검토', 20], ['다듬기', 20],
  ['연습', 20], ['공부', 40], ['복습', 30], ['풀기', 30], ['외우기', 20],
  ['청소', 20], ['정리', 20], ['닦기', 15], ['빨래', 30], ['짐 싸기', 45], ['이동', 30],
  ['운동', 30], ['달리기', 30], ['스트레칭', 10], ['산책', 30],
  ['회의', 30], ['발표', 20], ['제출', 10], ['올리기', 10], ['보내기', 5],
];
const SORTED_RULES = [...MINUTE_RULES].sort((a, b) => b[0].length - a[0].length);
export const DEFAULT_MINUTES = 15;

export function estimateMinutes(title: string): number {
  const explicit = splitTitleMinutes(title).minutes;
  if (explicit) return explicit;
  const t = title.replace(/\s+/g, ' ');
  for (const [k, m] of SORTED_RULES) if (t.includes(k)) return m;
  return DEFAULT_MINUTES;
}

/**
 * 제목만 있는 AI 결과에 예상 시간을 채운다(리프만).
 * 쪼개기에서 원래 단계에 시간이 있으면 그 시간에 맞춰 비율로 나눈다.
 */
export function withMinutes(drafts: StepDraft[], req: DecomposeRequest): StepDraft[] {
  const fill = (list: StepDraft[]): StepDraft[] =>
    list.map((d) => {
      const { title: rest, minutes } = splitTitleMinutes(d.title);
      // "단어 외우기 - 10분"에서 시간을 떼고 남는 꼬리
      const title = rest.replace(/[\s,:-]+$/, '') || rest;
      if (d.children?.length) return { title, children: fill(d.children) };
      return { title, minutes: minutes ?? estimateMinutes(title) };
    });
  const filled = fill(drafts);
  if (req.kind === 'split' && req.minutes && filled.every((d) => !d.children)) {
    const sum = filled.reduce((n, d) => n + (d.minutes ?? 0), 0);
    if (sum > 0) for (const d of filled) d.minutes = roundTo5((req.minutes * (d.minutes ?? 0)) / sum);
  }
  return filled;
}
