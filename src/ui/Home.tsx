import { useEffect, useState } from 'react';
import { decompose, type AiPhase } from '../ai';
import { useLiveQuery } from 'dexie-react-hooks';
import { addSteps, claimReward, pauseSession, resolveStaleSession, sessionMinutes, setDone, STALE_SESSION_MS, startSession } from '../db/ops';
import { useGoalSessions, useGoalTree, useOpenSession } from '../db/hooks';
import { db, type Goal, type WorkSession } from '../db/schema';
import { setSetting } from '../db/settings';
import type { HomeState } from '../model/goals';
import { nextAction, progress, type StepNode } from '../model/tree';
import { withCelebration } from '../reward/complete';
import { useActions } from './actions';
import { formatClock, formatMinutes, formatWhen, josa } from './format';
import { AiWait } from './AiWait';
import { HalfMark } from './HalfMark';

/**
 * 홈: 지금 하는 일 하나의 다음 단계 하나만 크게 [결정 2026-11-23].
 * 홈에 보이는 일은 다 끝내거나 다른 일을 고를 때까지 바뀌지 않고, 다 끝내면 축하 페이지에서 다음 일을 고른다.
 */
export function Home({ state, activeCount, completedCount }: { state: HomeState; activeCount: number; completedCount: number }) {
  const open = useOpenSession();
  // 시작해 두고 오래 지난 기록이 있으면 먼저 어떻게 됐는지 묻는다 [결정 2026-12-14]
  if (open && Date.now() - open.startedAt > STALE_SESSION_MS) return <StalePrompt session={open} />;
  if (state.kind === 'finished') return <Finished goal={state.goal} next={state.next} />;
  if (state.kind === 'focus') return <Focus goal={state.goal} others={activeCount - 1} />;
  return (
    <section className="home">
      <div className="home-empty">
        <HalfMark size={56} ratio={completedCount > 0 ? 1 : 0.5} />
        <h1>{completedCount > 0 ? '진행 중인 일을 모두 끝냈어요.' : '큰 목표도 반걸음씩.'}</h1>
        <p>이루고 싶은 일을 적으면 지금 바로 할 수 있는 작은 단계로 나눠 드려요.</p>
        <a className="primary" href="#/new">
          새 목표 만들기
        </a>
      </div>
    </section>
  );
}

function Focus({ goal, others }: { goal: Goal; others: number }) {
  const tree = useGoalTree(goal.id);
  const { run, notify } = useActions();
  const open = useOpenSession();
  const [splitting, setSplitting] = useState(false);
  const [phase, setPhase] = useState<AiPhase | null>(null);
  if (!tree) return <p className="loading">불러오는 중…</p>;
  const next = nextAction(tree);
  // 지금 이 단계를 하는 중인지 (시작 시각만 보여 준다. 흘러가는 시간은 보여 주지 않는다 [결정 2026-12-14])
  const started = open && next && open.stepId === next.node.id ? open : null;
  const start = () => {
    if (!next) return;
    void run('시작', goal.id, () => startSession(goal.id, next.node.id), { skipUndo: true });
  };
  const pause = () => {
    if (!started) return;
    void run('여기까지', goal.id, () => pauseSession(started.id), { skipUndo: true });
  };
  // 길잡이의 큰 흐름(하위 단계 없는 최상위 단계)에 도착하면 "작게 나누기"를 보여 준다 [결정 2026-12-14]
  const canSplit = !!next && next.path.length === 0;

  const split = async () => {
    if (!next || splitting) return;
    const node = next.node;
    setSplitting(true);
    // 하던 단계를 나누면 그 기록은 여기까지로 닫는다 (나눈 작은 단계부터 다시 시작)
    if (started) await pauseSession(started.id);
    try {
      const result = await run(
        '작게 나누기',
        goal.id,
        () => decompose({ kind: 'split', goal: goal.title, note: goal.note, step: node.title, minutes: node.minutes, path: [] }, undefined, { onPhase: setPhase }),
        { skipUndo: true },
      );
      if (!result) return;
      if (result.drafts.length === 0) {
        notify('더 나눌 방법을 찾지 못했어요. 일 페이지에서 하위 단계를 직접 추가해 보세요.');
        return;
      }
      await run('작게 나누기', goal.id, () => addSteps(goal.id, node.id, result.drafts, result.origin), {
        notify: `단계 ${result.drafts.length}개로 나눴어요${result.fallbackReason ? ' (기본 규칙 사용)' : ''}`,
      });
    } finally {
      setSplitting(false);
      setPhase(null);
    }
  };
  const href = `#/goal/${encodeURIComponent(goal.id)}`;

  const complete = () => {
    if (!next) return;
    const p = progress(tree);
    const last = p.done + 1 === p.total;
    // 마지막 단계면 축하하고, 홈은 다음 일로 넘어가지 않고 축하 페이지가 된다
    void run('완료', goal.id, () => withCelebration(goal.id, () => setDone(next.node.id, true)), {
      notify: last ? `${josa(goal.title, '을')} 모두 끝냈어요. 보관함으로 옮겼어요.` : undefined,
    });
  };

  return (
    <section className="home">
      <div className="focus">
        <a className="focus-link" href={href} aria-label={`${goal.title} 열기. 다음 할 일: ${next?.node.title ?? '첫 단계 적기'}`}>
          <span className="focus-goal">{goal.title}</span>
          {next ? (
            <span className="focus-next" key={next.node.id}>
              {next.path.length > 0 && <span className="focus-path">{next.path.join(' › ')}</span>}
              <span className="focus-step">{next.node.title}</span>
              {started ? (
                <span className="focus-meta focus-started">{formatClock(started.startedAt)}에 시작했어요</span>
              ) : next.node.minutes ? (
                <span className="focus-meta">{formatMinutes(next.node.minutes)}</span>
              ) : null}
            </span>
          ) : (
            <span className="focus-next">
              <span className="focus-step">첫 단계를 적어 보세요</span>
              <span className="focus-meta">눌러서 이 일의 단계를 추가하세요.</span>
            </span>
          )}
        </a>
        {next && (
          <div className="focus-buttons">
            {started ? (
              <button type="button" className="primary focus-done" onClick={complete} disabled={splitting}>
                끝냈어요
              </button>
            ) : (
              <button type="button" className="primary focus-done" onClick={start} disabled={splitting}>
                시작하기
              </button>
            )}
            <div className="focus-more">
              {started ? (
                <button type="button" className="link-btn" onClick={pause} disabled={splitting}>
                  여기까지 하기
                </button>
              ) : (
                <button type="button" className="link-btn" onClick={complete} disabled={splitting}>
                  끝냈어요
                </button>
              )}
              {canSplit && (
                <>
                  <span aria-hidden="true">·</span>
                  <button type="button" className="link-btn" onClick={() => void split()} disabled={splitting}>
                    {splitting ? '나누는 중…' : '작게 나누기'}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {splitting && <AiWait phase={phase} />}
      </div>
      <div className="home-actions">
        <a className="secondary" href="#/new">
          <span aria-hidden="true">＋</span> 새로 만들기
        </a>
        {others > 0 && <a href="#/goals">다른 일로 바꾸기 (진행 중인 일 {others}개)</a>}
      </div>
    </section>
  );
}

/** 시작해 두고 오래 지난 기록: 어떻게 됐는지 묻는다. 끝난 시각은 모르므로 적지 않는다 */
function StalePrompt({ session }: { session: WorkSession }) {
  const { run } = useActions();
  const info = useLiveQuery(async () => ({ goal: await db.goals.get(session.goalId), step: await db.steps.get(session.stepId) }), [session.id]);
  const gone = !!info && (!info.goal || !info.step);
  // 단계나 목표가 지워졌으면 묻지 않고 조용히 닫는다
  useEffect(() => {
    if (gone) void resolveStaleSession(session.id, 'paused').catch(console.error);
  }, [gone, session.id]);
  if (!info || !info.goal || !info.step) return <p className="loading">불러오는 중…</p>;
  // 끝냈어요: 보통 완료처럼 실행 취소할 수 있고, 마지막 단계면 축하한다
  const answer = (outcome: 'done' | 'paused') =>
    outcome === 'done'
      ? void run('완료', session.goalId, () => withCelebration(session.goalId, () => resolveStaleSession(session.id, 'done')))
      : void run('여기까지', session.goalId, () => resolveStaleSession(session.id, 'paused'), { skipUndo: true });
  return (
    <section className="home">
      <div className="focus">
        <div className="focus-link">
          <span className="focus-goal">{info.goal.title}</span>
          <span className="focus-next">
            <span className="focus-step">{info.step.title}</span>
            <span className="focus-meta">{formatWhen(session.startedAt)}에 시작한 일, 어떻게 됐어요?</span>
          </span>
        </div>
        <div className="focus-buttons">
          <button type="button" className="primary focus-done" onClick={() => answer('done')}>
            끝냈어요
          </button>
          <button type="button" className="secondary" onClick={() => answer('paused')}>
            여기까지 했어요
          </button>
        </div>
      </div>
    </section>
  );
}

/** 해 본 기록 요약: 며칠 동안, 실제로 걸린 시간 (끝난 시각을 아는 것만) */
function workSummary(sessions: readonly WorkSession[]): string {
  if (sessions.length === 0) return '';
  const days = new Set(sessions.map((s) => new Date(s.startedAt).toDateString())).size;
  const minutes = sessions.reduce((n, s) => n + (sessionMinutes(s) ?? 0), 0);
  return `${days}일 동안 해 왔어요${minutes ? ` · 실제 ${formatMinutes(minutes)}` : ''}`;
}

/** 리프 단계 수와 예상 시간 합 */
function totals(nodes: readonly StepNode[]): { count: number; minutes: number } {
  let count = 0;
  let minutes = 0;
  const visit = (list: readonly StepNode[]) => {
    for (const n of list) {
      if (n.children.length) visit(n.children);
      else {
        count++;
        minutes += n.minutes ?? 0;
      }
    }
  };
  visit(nodes);
  return { count, minutes };
}

/** 홈에 보이던 일을 다 끝냈을 때: 다음 일로 저절로 넘어가지 않고 여기서 고른다 */
function Finished({ goal, next }: { goal: Goal; next: Goal[] }) {
  const tree = useGoalTree(goal.id);
  const sessions = useGoalSessions(goal.id);
  const [choosing, setChoosing] = useState(false);
  if (!tree || !sessions) return <p className="loading">불러오는 중…</p>;
  const worked = workSummary(sessions);
  const { count, minutes } = totals(tree);
  const claimed = !!goal.rewardClaimedAt;

  return (
    <section className="home">
      <div className="finished">
        <HalfMark size={56} ratio={1} />
        <p className="finished-kicker">끝까지 왔어요</p>
        <h1 className="finished-title">{goal.title}</h1>
        <p className="finished-stats">
          단계 {count}개{minutes ? ` · 약 ${formatMinutes(minutes)}` : ''}
        </p>
        {worked && <p className="finished-stats">{worked}</p>}
        {goal.reward && (
          <div className="finished-reward">
            <span className="finished-reward-label">나에게 주는 보상</span>
            <span className="finished-reward-text">{goal.reward}</span>
            {claimed ? (
              <span className="finished-claimed">받음</span>
            ) : (
              <button type="button" className="secondary small" onClick={() => void claimReward(goal.id).catch(console.error)}>
                보상 받기
              </button>
            )}
          </div>
        )}
        <div className="finished-actions">
          {next.length > 0 && (
            <button type="button" className="primary" aria-expanded={choosing} onClick={() => setChoosing((c) => !c)}>
              다음 일 고르기
            </button>
          )}
          {/* 고정을 비워 두면 새로 만든 일이 가장 최근 일이 되어 홈에 고정된다 */}
          <a className={next.length > 0 ? 'secondary' : 'primary'} href="#/new" onClick={() => void setSetting('pinnedGoalId', null)}>
            새 목표 만들기
          </a>
        </div>
        {choosing && (
          <ul className="finished-next" aria-label="진행 중인 일">
            {next.map((g) => (
              <li key={g.id}>
                <button type="button" className="finished-next-item" onClick={() => void setSetting('pinnedGoalId', g.id)}>
                  {g.title}
                </button>
              </li>
            ))}
          </ul>
        )}
        <a className="finished-link" href={`#/goal/${encodeURIComponent(goal.id)}`}>
          끝낸 일 다시 보기
        </a>
      </div>
    </section>
  );
}
