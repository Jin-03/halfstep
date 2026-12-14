/**
 * 한 번의 분해 요청에 필요한 공용 정보: 목표 분석, 쓸 수 있는 템플릿, AI에게 보여 줄 맞춤 예시.
 * decompose()가 한 번 만들어 모든 엔진에 넘긴다.
 */
import type { StepDraft } from '../db/ops';
import { listUserTemplates } from '../db/templates';
import { TEMPLATES } from '../model/templates';
import { analyzeGoal, templateFor, withNote, type GoalAnalysis } from './analyze';
import { TYPE_EXAMPLES, type HandExample } from './examples';
import type { DecomposeRequest, RuleTemplate } from './types';

export interface Example {
  goal: string;
  /** 길잡이(큰 흐름, 하위 단계 없음)를 AI 답 형식(JSON)으로 쓴 예시 답 */
  answer: string;
  /** 같은 예시의 첫 흐름을 나눈 답 (쪼개기 예시로 쓴다). 없으면 기본 쪼개기 예시 */
  split?: { step: string; steps: string[] };
}

export interface DecomposeContext {
  analysis: GoalAnalysis;
  templates: RuleTemplate[];
  example: Example;
}

/** 기본 템플릿을 규칙 엔진 형식으로 */
export const BUILTIN: RuleTemplate[] = TEMPLATES.map((t) => ({ id: t.id, title: t.title, keywords: t.keywords, steps: t.steps }));

/** 단계 초안 → AI 답 형식 */
export function toAnswer(drafts: readonly StepDraft[]): string {
  return JSON.stringify({
    steps: drafts.map((d) =>
      d.children?.length ? { title: d.title, substeps: d.children.map((c) => c.title) } : { title: d.title },
    ),
  });
}

/** 유형을 못 정했을 때의 예시 (손으로 쓴 일반 예시) */
export const DEFAULT_EXAMPLE: Example = handExample(TYPE_EXAMPLES.general);

function handExample(ex: HandExample): Example {
  return {
    goal: ex.goal,
    answer: toAnswer(ex.stages.map((title) => ({ title }))),
    split: { step: ex.stages[0], steps: ex.first },
  };
}

/**
 * AI에게 보여 줄 예시: 맞는 내 템플릿 → 유형별로 손으로 쓴 예시 (src/ai/examples.ts).
 * 작은 모델은 규칙을 읽는 것보다 예시를 흉내 내는 걸 잘하므로, 예시는 "좋은 답"이어야 한다.
 * 기본 템플릿과 규칙 계획은 쓰지 않는다: 베끼면 AI를 쓴 의미가 없고 "3개" 같은 말투가 옮는다 (2026-12-14).
 */
export function exampleFor(a: GoalAnalysis, templates: readonly RuleTemplate[]): Example {
  const t = templateFor(a, templates.filter((x) => x.mine));
  if (t) {
    const first = t.steps[0];
    return {
      goal: t.title,
      answer: toAnswer(t.steps.map((s) => ({ title: s.title }))),
      ...(first?.children?.length ? { split: { step: first.title, steps: first.children.map((c) => c.title) } } : {}),
    };
  }
  return handExample(TYPE_EXAMPLES[a.type]);
}

export function contextFor(req: DecomposeRequest, templates: readonly RuleTemplate[] = BUILTIN): DecomposeContext {
  const analysis = withNote(analyzeGoal(req.goal), req.note);
  return { analysis, templates: [...templates], example: exampleFor(analysis, templates) };
}

/** 내 템플릿까지 불러와서 만든다 (내 템플릿이 앞) */
export async function makeContext(req: DecomposeRequest): Promise<DecomposeContext> {
  const mine = (await listUserTemplates()).map((t) => ({ id: t.id, title: t.title, keywords: t.keywords, steps: t.steps, mine: true }));
  return contextFor(req, [...mine, ...BUILTIN]);
}
