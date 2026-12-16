import { useSyncExternalStore } from 'react';
import { undoStack } from '../model/undo';
import { useActions, withDetail } from './actions';

/**
 * 설정 > 되돌리기 (2026-12-14): 실행 취소·다시 실행을 화면 위에서 빼고 여기로 옮겼다.
 * 중요한 것을 실수로 지웠을 때 쓰는 곳. 앱을 닫았다 열어도 기록이 남는다.
 * 삭제 직후의 알림에 있는 "실행 취소"와 Ctrl+Z는 그대로 쓸 수 있다.
 */
export function HistorySettings() {
  const { undo, redo, undoLabel, redoLabel } = useActions();
  const entries = useSyncExternalStore(undoStack.subscribe, () => undoStack.entries());

  return (
    <section className="data-settings">
      <h1>되돌리기</h1>
      <p className="hint">실수로 지우거나 바꾼 것을 되돌려요. 최근 작업부터 하나씩 되돌릴 수 있어요. 앱을 닫았다 열어도 최근 30개까지 남아 있어요.</p>

      <div className="button-row">
        <button type="button" className="primary" disabled={!undoLabel} onClick={() => void undo()}>
          {undoLabel ? `되돌리기: ${undoLabel}` : '되돌릴 작업이 없어요'}
        </button>
        {redoLabel && (
          <button type="button" className="secondary" onClick={() => void redo()}>
            다시 하기: {redoLabel}
          </button>
        )}
      </div>

      {entries.length > 0 && (
        <>
          <h2 className="list-heading">최근 작업</h2>
          <ol className="history-list">
            {entries.map((e, i) => (
              <li key={i} className={i === 0 ? 'is-next' : undefined}>
                <span className="history-label">{withDetail(e)}</span>
                {e.goalTitle && <span className="meta">{e.goalTitle}</span>}
              </li>
            ))}
          </ol>
          <p className="hint small">맨 위 작업부터 차례로 되돌려요.</p>
        </>
      )}
    </section>
  );
}
