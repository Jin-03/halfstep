import { useOpenSession } from '../db/hooks';
import type { Goal } from '../db/schema';
import { setSetting } from '../db/settings';
import type { GoalSummary } from '../model/goals';
import { progressText } from './format';

/** 홈에 올릴 일 고르기 (홈의 "다른 일로 바꾸기"와 축하 페이지의 "다음 일 고르기"가 함께 쓴다) */
export function GoalPicker({ id, goals, summaries }: { id: string; goals: Goal[]; summaries: ReadonlyMap<string, GoalSummary> }) {
  const open = useOpenSession();
  const pick = (g: Goal) => {
    void setSetting('pinnedGoalId', g.id).catch(console.error);
    window.scrollTo(0, 0);
  };
  return (
    <ul id={id} className="goal-picker" role="list" aria-label="진행 중인 일">
      {goals.map((g) => (
        <li key={g.id}>
          <button type="button" onClick={() => pick(g)}>
            <span>{g.title}</span>
            <span className="list-meta">
              {progressText(summaries.get(g.id)?.progress)}
              {/* 시작해 둔 채 홈만 다른 일로 바꾼 경우 */}
              {open?.goalId === g.id && ' · 하는 중'}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
