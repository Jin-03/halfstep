import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Goal, type StepRow, type WorkSession } from './schema';
import { buildTree, progress, type StepNode } from '../model/tree';
import type { GoalSummary } from '../model/goals';

/** 목표 목록 (최신순). 로딩 중에는 undefined */
export function useGoals(): Goal[] | undefined {
  return useLiveQuery(() => db.goals.orderBy('createdAt').reverse().toArray(), []);
}

/** 한 목표의 단계 트리. 로딩 중에는 undefined */
export function useGoalTree(goalId: string | null): StepNode[] | undefined {
  return useLiveQuery(
    async () => (goalId ? buildTree(await db.steps.where('goalId').equals(goalId).toArray()) : []),
    [goalId],
  );
}

/** 목표별 진행률과 최근 완료 시각. 로딩 중에는 undefined */
export function useGoalSummaries(): Map<string, GoalSummary> | undefined {
  return useLiveQuery(async () => {
    const rows = await db.steps.toArray();
    const byGoal = new Map<string, StepRow[]>();
    for (const r of rows) {
      const list = byGoal.get(r.goalId);
      if (list) list.push(r);
      else byGoal.set(r.goalId, [r]);
    }
    return new Map(
      [...byGoal].map(([id, list]) => {
        const lastDoneAt = list.reduce<number | null>((m, r) => (r.doneAt !== null && (m === null || r.doneAt > m) ? r.doneAt : m), null);
        return [id, { progress: progress(buildTree(list)), lastDoneAt }];
      }),
    );
  }, []);
}

/** 하던 중인 기록 (없으면 null). 로딩 중에는 undefined */
export function useOpenSession(): WorkSession | null | undefined {
  return useLiveQuery(async () => (await db.sessions.filter((s) => !s.outcome).first()) ?? null, []);
}

/** 한 목표의 해 본 기록 (시작 순). 로딩 중에는 undefined */
export function useGoalSessions(goalId: string | null): WorkSession[] | undefined {
  return useLiveQuery(async () => (goalId ? db.sessions.where('goalId').equals(goalId).sortBy('startedAt') : []), [goalId]);
}

/** 해 본 기록 페이지: 최근 기록과 그 단계·목표 제목. 로딩 중에는 undefined */
export function useSessionLog(limit = 500) {
  return useLiveQuery(async () => {
    const sessions = await db.sessions.orderBy('startedAt').reverse().limit(limit).toArray();
    const steps = await db.steps.bulkGet([...new Set(sessions.map((s) => s.stepId))]);
    const goals = await db.goals.bulkGet([...new Set(sessions.map((s) => s.goalId))]);
    const stepTitle = new Map(steps.filter((s) => !!s).map((s) => [s!.id, s!.title]));
    const goalTitle = new Map(goals.filter((g) => !!g).map((g) => [g!.id, g!.title]));
    return { sessions, stepTitle, goalTitle };
  }, [limit]);
}
