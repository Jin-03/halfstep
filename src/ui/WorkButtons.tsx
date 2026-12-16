import { useState } from 'react';
import type { StaleWork } from '../db/hooks';
import { resolveStaleSession } from '../db/ops';
import { withCelebration } from '../reward/complete';
import { useActions } from './actions';
import { formatMinutes, formatWhen } from './format';

/**
 * 시작·끝 버튼 두 개 (홈과 일 페이지가 함께 쓴다) [결정 2026-12-16].
 * 자리는 고정하고 진한 색만 옮긴다: 왼쪽 시작하기/여기까지 하기, 오른쪽 끝냈어요.
 * 시작하기를 두 번 눌러도 단계가 끝나지 않는다.
 */
export function WorkButtons({
  started,
  onStart,
  onPause,
  onDone,
  disabled,
}: {
  started: boolean;
  onStart: () => void;
  onPause: () => void;
  onDone: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="work-buttons">
      <button type="button" className={started ? 'secondary' : 'primary'} onClick={started ? onPause : onStart} disabled={disabled}>
        {started ? '여기까지 하기' : '시작하기'}
      </button>
      <button type="button" className={started ? 'primary' : 'secondary'} onClick={onDone} disabled={disabled}>
        끝냈어요
      </button>
    </div>
  );
}

/** "○시에 시작한 일, 어떻게 됐어요?" */
export function staleQuestion(work: StaleWork): string {
  return `${formatWhen(work.session.startedAt)}에 시작한 일, 어떻게 됐어요?`;
}

/**
 * 시작해 두고 오래 지난 기록에 답하기. 계속 하고 있었는지 잊고 있었는지는 본인만 안다:
 * "방금까지 했어요"를 체크하면 지금을 끝낸 시각으로 적고, 아니면 비워 둔다(시간 합에서 빠짐) [결정 2026-12-16].
 */
export function StaleAnswer({ work }: { work: StaleWork }) {
  const { run } = useActions();
  const [justNow, setJustNow] = useState(false);
  const { session, minutes } = work;
  const answer = (outcome: 'done' | 'paused') =>
    outcome === 'done'
      ? // 보통 완료처럼 실행 취소할 수 있고, 마지막 단계면 축하한다
        void run('완료', session.goalId, () => withCelebration(session.goalId, () => resolveStaleSession(session.id, 'done', justNow)), {
          detail: work.step?.title,
        })
      : void run('여기까지', session.goalId, () => resolveStaleSession(session.id, 'paused', justNow), { skipUndo: true });
  return (
    <>
      <label className="just-now">
        <input type="checkbox" checked={justNow} onChange={(e) => setJustNow(e.target.checked)} />
        <span>
          방금까지 했어요 <span className="nowrap">({formatMinutes(minutes)}으로 기록)</span>
        </span>
      </label>
      <div className="work-buttons">
        <button type="button" className="secondary" onClick={() => answer('paused')}>
          여기까지 했어요
        </button>
        <button type="button" className="primary" onClick={() => answer('done')}>
          끝냈어요
        </button>
      </div>
    </>
  );
}
