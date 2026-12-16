import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { isStale } from './ops';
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

/** 지금 시각. 1분마다, 그리고 앱으로 돌아왔을 때 새로 읽는다 */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return now;
}

/** 시작해 두고 오래 지난 기록. goal·step은 지워졌으면 없다 */
export interface StaleWork {
  session: WorkSession;
  goal?: Goal;
  step?: StepRow;
  /** 시작한 뒤 지금까지(분) */
  minutes: number;
}

/** 시작해 두고 오래 지나 어떻게 됐는지 물어야 할 기록. 없거나 로딩 중이면 null */
export function useStaleWork(): StaleWork | null {
  const now = useNow();
  const work = useLiveQuery(async () => {
    const session = await db.sessions.filter((s) => !s.outcome).first();
    return session ? { session, goal: await db.goals.get(session.goalId), step: await db.steps.get(session.stepId) } : null;
  }, []);
  if (!work || !isStale(work.session, work.step?.minutes, now)) return null;
  return { ...work, minutes: Math.round((now - work.session.startedAt) / 60_000) };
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
