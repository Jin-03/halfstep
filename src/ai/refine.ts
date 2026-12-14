/**
 * 결과 검사 (규칙·AI 공용). 어느 엔진이 낸 결과든 반걸음 기준에 맞게 다듬는다.
 * - 다짐뿐인 단계("열심히 하기")는 뺀다 (단계가 하나만 남으면 그대로 둔다)
 * - 목표 나누기: 첫 단계가 FIRST_STEP_MAX분보다 길면 그 단계를 성격에 맞게 더 작게 나눈다
 */
import type { StepDraft } from '../db/ops';
import { splitByPattern } from './rules';
import { FIRST_STEP_MAX, SPLIT_PATTERNS, VAGUE } from './rulesData';
import type { DecomposeRequest } from './types';

function dropVague(list: StepDraft[]): StepDraft[] {
  const kept = list
    .filter((d) => !VAGUE.test(d.title.trim()))
    .map((d) => (d.children?.length ? { ...d, children: dropVague(d.children) } : d))
    .map((d) => (d.children && d.children.length === 0 ? (({ children: _c, ...rest }) => rest)(d) : d));
  return kept.length > 0 ? kept : list;
}

/** @param autoSplit false면 첫 단계를 규칙으로 쪼개지 않는다 (AI 길잡이: 첫 흐름은 AI에게 따로 쪼개 달라고 한다) */
export function refine(drafts: StepDraft[], req: DecomposeRequest, autoSplit = true): StepDraft[] {
  const out = dropVague(structuredClone(drafts));
  if (req.kind === 'goal' && autoSplit) {
    // 최상위 첫 단계만 본다. 하위 단계를 또 나누면 3단계 깊이가 되고 "어휘 외우기 > 앞부분 25분 하기"처럼 어색해진다.
    const first = out[0];
    // 단계 성격에 맞고 자동으로 붙여도 되는 패턴이 있을 때만 쪼갠다. "만들기"처럼 뜻이 넓은 패턴은
    // "시간표 만들기 > 재료와 도구 꺼내 두기"처럼 엉뚱해지므로 자동으로는 쓰지 않는다 (2026-12-14 비교).
    const p = first && !first.children?.length ? SPLIT_PATTERNS.find((x) => x.match.test(first.title)) : undefined;
    if (first && p && p.auto !== false && (first.minutes ?? 0) > FIRST_STEP_MAX) {
      first.children = splitByPattern(first.title, first.minutes);
      delete first.minutes;
    }
  }
  return out;
}
