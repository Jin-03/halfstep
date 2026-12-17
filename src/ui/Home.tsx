import { useEffect, useState } from 'react';
import { decompose, type AiPhase } from '../ai';
import { actualMinutes, addSteps, pauseSession, resolveStaleSession, setDone, startSession } from '../db/ops';
import { useGoalSessions, useGoalTree, useOpenSession, useStaleWork, type StaleWork } from '../db/hooks';
import type { Goal } from '../db/schema';
import { setSetting } from '../db/settings';
import type { GoalSummary, HomeState } from '../model/goals';
import { doneBefore, nextAction, progress } from '../model/tree';
import { withCelebration } from '../reward/complete';
import { useActions } from './actions';
import { finishedText, formatClock, formatMinutes, josa } from './format';
import { AiWait } from './AiWait';
import { GoalPicker } from './GoalPicker';
import { ImportBackup } from './ImportBackup';
import { StaleAnswer, staleQuestion, WorkButtons } from './WorkButtons';

/**
 * 홈: 지금 하는 일 하나의 다음 단계 하나만 크게 [결정 2026-11-23].
 * 홈에 보이는 일은 다 끝내거나 다른 일을 고를 때까지 바뀌지 않고, 다 끝내면 축하 페이지에서 다음 일을 고른다.
 */
export function Home({
  state,
  active,
  summaries,
  completedCount,
}: {
  state: HomeState;
  active: Goal[];
  summaries: ReadonlyMap<string, GoalSummary>;
  completedCount: number;
}) {
  const stale = useStaleWork();
  // 시작해 두고 오래 지난 기록이 있으면 먼저 어떻게 됐는지 묻는다 [결정 2026-12-14]
  if (stale) return <StalePrompt key={stale.session.id} work={stale} />;
  if (state.kind === 'finished') return <Finished goal={state.goal} next={state.next} summaries={summaries} />;
  if (state.kind === 'focus') {
    // key: 다른 일로 바꾸면 펼친 목록을 접고 새로 시작한다
    return <Focus key={state.goal.id} goal={state.goal} others={active.filter((g) => g.id !== state.goal.id)} summaries={summaries} />;
  }
  return (
    <section className="home">
      <div className="home-empty">
        <h1>{completedCount > 0 ? '진행 중인 일을 모두 끝냈어요.' : '큰 목표도 반걸음씩.'}</h1>
        <p>이루고 싶은 일을 적으면 지금 바로 할 수 있는 작은 단계로 나눠 드려요.</p>
        <a className="primary" href="#/new">
          새 목표 만들기
        </a>
        {/* 데이터가 지워졌거나 기기를 바꿨을 때 바로 되살리게 [결정 2026-12-17] */}
        {completedCount === 0 && <ImportBackup label="백업에서 가져오기" />}
      </div>
    </section>
  );
}

function Focus({ goal, others, summaries }: { goal: Goal; others: Goal[]; summaries: ReadonlyMap<string, GoalSummary> }) {
  const tree = useGoalTree(goal.id);
  const { run, notify } = useActions();
  const open = useOpenSession();
  const [switching, setSwitching] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [phase, setPhase] = useState<AiPhase | null>(null);
  if (!tree) return <p className="loading">불러오는 중...</p>;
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
        () => decompose({ kind: 'split', goal: goal.title, note: goal.note, step: node.title, minutes: node.minutes, path: [], done: doneBefore(tree, node.id) }, undefined, { onPhase: setPhase }),
        { skipUndo: true },
      );
      if (!result) return;
      if (result.drafts.length === 0) {
        notify('더 나눌 방법을 찾지 못했어요. 일 페이지에서 하위 단계를 직접 추가해 보세요.');
        return;
      }
      await run('작게 나누기', goal.id, () => addSteps(goal.id, node.id, result.drafts, result.origin), {
        detail: node.title,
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
      detail: next.node.title,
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
              {next.path.length > 0 && <span className="focus-path">{next.path.join(' > ')}</span>}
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
            <WorkButtons started={!!started} onStart={start} onPause={pause} onDone={complete} disabled={splitting} />
            {canSplit && (
              <button type="button" className="link-btn focus-split" onClick={() => void split()} disabled={splitting}>
                {splitting ? '나누는 중...' : '작게 나누기'}
              </button>
            )}
          </div>
        )}
        {splitting && <AiWait phase={phase} />}
      </div>
      <div className="home-actions">
        <a className="secondary" href="#/new">
          <span aria-hidden="true">+</span> 새 목표
        </a>
        {/* 평소에는 접어 두어 홈은 단계 하나에 집중한다 */}
        {others.length > 0 && (
          <button
            type="button"
            className="link-btn home-switch"
            aria-expanded={switching}
            aria-controls={switching ? 'home-picker' : undefined}
            onClick={() => setSwitching((v) => !v)}
            disabled={splitting}
          >
            {switching ? '바꾸지 않기' : `다른 일로 바꾸기 (${others.length}개)`}
          </button>
        )}
        {switching && others.length > 0 && <GoalPicker id="home-picker" goals={others} summaries={summaries} />}
      </div>
    </section>
  );
}

/** 시작해 두고 오래 지난 기록: 어떻게 됐는지 먼저 묻는다 */
function StalePrompt({ work }: { work: StaleWork }) {
  const { session, goal, step } = work;
  const gone = !goal || !step;
  // 단계나 목표가 지워졌으면 묻지 않고 조용히 닫는다
  useEffect(() => {
    if (gone) void resolveStaleSession(session.id, 'paused').catch(console.error);
  }, [gone, session.id]);
  if (!goal || !step) return <p className="loading">불러오는 중...</p>;
  return (
    <section className="home">
      <div className="focus">
        <div className="focus-link">
          <span className="focus-goal">{goal.title}</span>
          <span className="focus-next">
            <span className="focus-step">{step.title}</span>
            <span className="focus-meta">{staleQuestion(work)}</span>
          </span>
        </div>
        <div className="focus-buttons">
          <StaleAnswer work={work} />
        </div>
      </div>
    </section>
  );
}

/**
 * 홈에 보이던 일을 다 끝냈을 때: 다음 일로 저절로 넘어가지 않고 여기서 고른다.
 * 해낸 것은 한 문장으로만 보여 주고, 다음 일 목록은 부담스럽지 않게 접어 둔다 [결정 2026-12-16]
 */
function Finished({ goal, next, summaries }: { goal: Goal; next: Goal[]; summaries: ReadonlyMap<string, GoalSummary> }) {
  const tree = useGoalTree(goal.id);
  const sessions = useGoalSessions(goal.id);
  const [choosing, setChoosing] = useState(false);
  if (!tree || !sessions) return <p className="loading">불러오는 중...</p>;
  const days = new Set(sessions.map((s) => new Date(s.startedAt).toDateString())).size;

  return (
    <section className="home">
      <div className="finished">
        <h1 className="finished-title">{josa(goal.title, '을')} 끝냈어요</h1>
        <p className="finished-work">{finishedText({ days, minutes: actualMinutes(sessions), steps: progress(tree).total })}</p>
        <p className="finished-rest">잠시 쉬었다 가도 좋아요.</p>
        {goal.reward && !goal.rewardClaimedAt && (
          <a className="finished-link" href="#/rewards">
            받을 보상: {goal.reward}
          </a>
        )}
        <div className="finished-actions">
          {next.length > 0 && (
            <button type="button" className="primary" aria-expanded={choosing} onClick={() => setChoosing((c) => !c)}>
              다음 일
            </button>
          )}
          {/* 고정을 비워 두면 새로 만든 일이 가장 최근 일이 되어 홈에 고정된다 */}
          <a className={next.length > 0 ? 'secondary' : 'primary'} href="#/new" onClick={() => void setSetting('pinnedGoalId', null)}>
            새 목표
          </a>
        </div>
        {choosing && <GoalPicker id="next-picker" goals={next} summaries={summaries} />}
        <a className="finished-link" href={`#/goal/${encodeURIComponent(goal.id)}`}>
          끝낸 일 다시 보기
        </a>
      </div>
    </section>
  );
}
