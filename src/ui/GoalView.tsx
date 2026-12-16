import { useState } from 'react';
import { decompose, type AiPhase } from '../ai';
import { AiWait } from './AiWait';
import { addStep, addSteps, deleteGoal, pauseSession, setDone, startSession, updateGoal } from '../db/ops';
import { useGoalTree, useOpenSession, useStaleWork } from '../db/hooks';
import type { Goal } from '../db/schema';
import type { StepNode } from '../model/tree';
import { nextAction, progress, remainingMinutes } from '../model/tree';
import { useActions } from './actions';
import { templateFromGoal } from '../db/templates';
import { navigate } from '../router';
import { withCelebration } from '../reward/complete';
import { setSetting, useSetting } from '../db/settings';
import { AddStepInput } from './AddStepInput';
import { EditableText } from './EditableText';
import { EditToggle } from './EditToggle';
import { formatClock, formatMinutes } from './format';
import { StepTree } from './StepTree';
import { StaleAnswer, staleQuestion, WorkButtons } from './WorkButtons';

export function GoalView({ goal, editing, onEditing }: { goal: Goal; editing: boolean; onEditing: (next: boolean) => void }) {
  const tree = useGoalTree(goal.id);
  const { run, notify } = useActions();
  const [suggesting, setSuggesting] = useState(false);
  const [phase, setPhase] = useState<AiPhase | null>(null);
  const pinnedId = useSetting('pinnedGoalId');
  const open = useOpenSession();
  const staleWork = useStaleWork();
  const isPinned = pinnedId === goal.id;
  if (!tree) return <p className="loading">불러오는 중…</p>;

  const p = progress(tree);
  const next = nextAction(tree);
  const rem = remainingMinutes(tree);
  // 지금 이 단계를 하는 중인지, 이 일에 시작해 두고 오래 지난 기록이 있는지
  const started = open && next && open.stepId === next.node.id ? open : null;
  const stale = staleWork?.step && staleWork.session.goalId === goal.id ? staleWork : null;
  const rewardLabel = goal.rewardClaimedAt ? '받은 보상' : p.total > 0 && p.done === p.total ? '받을 보상' : '다 끝내면';
  const add = (title: string) => run('단계 추가', goal.id, () => addStep(goal.id, null, { title }), { detail: title });

  const suggestMore = async () => {
    setSuggesting(true);
    try {
      // 엔진 호출은 기록하지 않고, 실제로 단계를 더할 때만 실행 취소 기록을 남긴다.
      const result = await run(
        '단계 더 제안',
        goal.id,
        () =>
          decompose({ kind: 'more', goal: goal.title, note: goal.note, existing: allTitles(tree), doneRatio: progress(tree).ratio }, undefined, {
            onPhase: setPhase,
          }),
        { skipUndo: true },
      );
      if (!result) return;
      if (result.drafts.length === 0) {
        notify('더 제안할 단계가 없어요.');
        return;
      }
      await run('단계 더 제안', goal.id, () => addSteps(goal.id, null, result.drafts, result.origin), {
        detail: `단계 ${result.drafts.length}개`,
        notify: `단계 ${result.drafts.length}개를 더했어요${result.fallbackReason ? ' (기본 규칙 사용)' : ''}`,
      });
    } finally {
      setSuggesting(false);
      setPhase(null);
    }
  };

  return (
    <article className="goal">
      <header className={`goal-head ${editing ? 'is-editing' : ''}`}>
        {/* 제목·메모·보상은 편집 중에만 고친다. 비어 있는 메모와 보상은 평소에 보이지 않는다 [결정 2026-12-16] */}
        {editing ? (
          <>
            <div className="goal-title-row">
              <EditableText
                className="goal-title"
                label="목표 제목"
                value={goal.title}
                onSave={(t) => void run('목표 이름 수정', goal.id, () => updateGoal(goal.id, { title: t }))}
              />
              <EditToggle className="in-page" editing onChange={onEditing} />
            </div>
            <EditableText
              className="goal-note"
              label="메모"
              multiline
              allowEmpty
              placeholder="메모 추가"
              value={goal.note ?? ''}
              onSave={(t) => void run('메모 수정', goal.id, () => updateGoal(goal.id, { note: t }))}
            />
            <div className="goal-reward">
              <span className="goal-reward-label">{rewardLabel}</span>
              <EditableText
                label="다 끝내면 나에게 줄 보상"
                allowEmpty
                placeholder="나에게 줄 보상 정하기"
                value={goal.reward ?? ''}
                onSave={(t) => void run('보상 수정', goal.id, () => updateGoal(goal.id, { reward: t }))}
              />
            </div>
          </>
        ) : (
          <>
            <div className="goal-title-row">
              <h1 className="goal-title">{goal.title}</h1>
              <EditToggle className="in-page" editing={false} onChange={onEditing} />
            </div>
            {goal.note && <p className="goal-note">{goal.note}</p>}
            {goal.reward && (
              <p className="goal-reward">
                <span className="goal-reward-label">{rewardLabel}</span>
                <span>{goal.reward}</span>
              </p>
            )}
          </>
        )}
        {p.total > 0 && (
          <div className="progress">
            <div
              className="bar"
              role="progressbar"
              aria-label="진행률"
              aria-valuemin={0}
              aria-valuemax={p.total}
              aria-valuenow={p.done}
            >
              <span style={{ width: `${p.ratio * 100}%` }} />
            </div>
            <p className="progress-text">
              {p.done}/{p.total}단계
              {rem.minutes > 0 && ` · 남은 시간 약 ${formatMinutes(rem.minutes)}`}
              {rem.unknown > 0 && ` · 시간 미정 ${rem.unknown}개`}
            </p>
          </div>
        )}
      </header>

      {p.total > 0 && (
        <section className={`next ${next ? '' : 'is-complete'}`} aria-label="다음 할 일">
          {stale ? (
            <div className="next-body" key={stale.session.id}>
              <p className="next-title">{stale.step?.title}</p>
              <p className="next-meta">{staleQuestion(stale)}</p>
              <StaleAnswer work={stale} />
            </div>
          ) : next ? (
            <div className="next-body">
              {next.path.length > 0 && <p className="next-path">{next.path.join(' › ')}</p>}
              <p className="next-title">{next.node.title}</p>
              {started ? (
                <p className="next-meta focus-started">{formatClock(started.startedAt)}에 시작했어요</p>
              ) : next.node.minutes ? (
                <p className="next-meta">{formatMinutes(next.node.minutes)}</p>
              ) : null}
              <WorkButtons
                started={!!started}
                onStart={() =>
                  void run(
                    '시작',
                    goal.id,
                    async () => {
                      await startSession(goal.id, next.node.id);
                      // 시작한 일이 지금 하는 일이므로 홈에도 올린다 [결정 2026-12-16]
                      await setSetting('pinnedGoalId', goal.id);
                    },
                    { skipUndo: true },
                  )
                }
                onPause={() => started && void run('여기까지', goal.id, () => pauseSession(started.id), { skipUndo: true })}
                onDone={() => void run('완료', goal.id, () => withCelebration(goal.id, () => setDone(next.node.id, true)), { detail: next.node.title })}
              />
            </div>
          ) : (
            <div className="next-body">
              <p className="next-title">모든 단계를 끝냈어요.</p>
              <p className="next-meta">더 할 일이 생기면 아래에 단계를 추가하세요.</p>
            </div>
          )}
        </section>
      )}

      <section className={`steps ${editing ? 'is-editing' : ''}`} aria-label="단계">
        {editing && tree.length > 0 && <p className="editing-note">단계를 눌러 이름을 고치고, ⋯로 옮기거나 지울 수 있어요</p>}
        {tree.length === 0 && (
          <p className="empty">첫 단계를 적어 보세요. 지금 바로 시작할 수 있을 만큼 작게요.</p>
        )}
        <StepTree nodes={tree} goalId={goal.id} goalTitle={goal.title} goalNote={goal.note} nextId={next?.node.id ?? null} editing={editing} />
        <AddStepInput placeholder="단계 추가" onAdd={add} autoFocus={tree.length === 0} />
        <button type="button" className="text-btn flush suggest-btn" disabled={suggesting} onClick={() => void suggestMore()}>
          {suggesting ? '제안하는 중…' : '단계 더 제안받기'}
        </button>
        {suggesting && <AiWait phase={phase} />}
      </section>

      <footer className="goal-foot">
        <div className="goal-foot-actions">
          {/* 홈에 보이는 일은 다 끝내거나 여기서 다른 일을 고를 때까지 바뀌지 않는다. 끝낸 일은 홈에 올리지 않는다 */}
          {p.total > 0 && p.done === p.total ? null : isPinned ? (
            <span className="goal-pinned">지금 홈에 보이는 일이에요</span>
          ) : (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                void setSetting('pinnedGoalId', goal.id);
                notify('이제 홈에서 이 일을 해요.');
              }}
            >
              홈에서 이 일 하기
            </button>
          )}
          {tree.length > 0 && (
            <button
              type="button"
              className="text-btn"
              onClick={async () => {
                const id = await run('템플릿으로 저장', null, () => templateFromGoal(goal.id), { skipUndo: true });
                if (id) {
                  notify('템플릿으로 저장했어요. 키워드를 넣어 두면 자동 나누기에도 쓰여요.');
                  navigate({ name: 'template', id });
                }
              }}
            >
              템플릿으로 저장
            </button>
          )}
          {/* 삭제는 편집 모드에서만 */}
          {editing && (
            <button
              type="button"
              className="text-btn danger"
              onClick={async () => {
                await run('목표 삭제', goal.id, () => deleteGoal(goal.id), { notify: '목표를 삭제했어요' });
                navigate({ name: 'goals' }, { replace: true });
              }}
            >
              이 목표 삭제
            </button>
          )}
        </div>
      </footer>
    </article>
  );
}

function allTitles(nodes: readonly StepNode[]): string[] {
  return nodes.flatMap((n) => [n.title, ...allTitles(n.children)]);
}
