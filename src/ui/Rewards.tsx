import { useState } from 'react';
import { claimReward, unclaimReward } from '../db/ops';
import type { Goal } from '../db/schema';
import { useActions } from './actions';

const dateFmt = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
const goalHref = (g: Goal) => `#/goal/${encodeURIComponent(g.id)}`;

/**
 * 보상 [결정 2026-12-16]: 다 끝낸 일의 보상이 저절로 모이고, 정말로 누렸을 때 "받기"를 누른다.
 * 받는 곳은 여기 하나다. 진행 중인 일의 보상은 아직 받을 수 없으므로 보여 주지 않는다.
 */
export function Rewards({ pending, claimed }: { pending: Goal[]; claimed: Goal[] }) {
  const { run, notify } = useActions();
  // 방금 받은 보상만 도장이 찍히는 움직임을 보여 준다
  const [justClaimed, setJustClaimed] = useState<string | null>(null);
  const claim = async (g: Goal) => {
    setJustClaimed(g.id);
    const ok = await run('보상 받기', g.id, () => claimReward(g.id).then(() => true), { skipUndo: true });
    if (!ok) return;
    // 설정의 되돌리기는 차례로 되돌리는 방식이라 넣지 않고, 잘못 누른 직후에만 여기서 취소한다
    notify('보상을 받았어요', 'info', () => void run('보상 받기 취소', g.id, () => unclaimReward(g.id), { skipUndo: true }));
  };

  return (
    <section className="list-page">
      <header className="page-head">
        <h1>보상</h1>
      </header>
      <p className="hint">일을 다 끝내면 나에게 약속한 보상이 여기로 들어와요. 보상을 누렸을 때 "받기"를 눌러 주세요.</p>

      <h2 className="list-heading">받을 보상</h2>
      {pending.length === 0 ? (
        <p className="empty">지금은 받을 보상이 없어요.</p>
      ) : (
        <ul className="reward-list" role="list">
          {pending.map((g) => (
            <li key={g.id}>
              <span className="reward-body">
                <span className="reward-text">{g.reward}</span>
                <a className="list-meta" href={goalHref(g)}>
                  {g.title}
                </a>
              </span>
              <button type="button" className="primary small" aria-label={`${g.reward} 받기`} onClick={() => void claim(g)}>
                받기
              </button>
            </li>
          ))}
        </ul>
      )}

      {claimed.length > 0 && (
        <>
          <h2 className="list-heading">받은 보상</h2>
          <ul className="reward-list is-claimed" role="list">
            {claimed.map((g) => (
              <li key={g.id}>
                <span className="reward-body">
                  <span className="reward-text">{g.reward}</span>
                  <span className="list-meta">
                    <a href={goalHref(g)}>{g.title}</a> <span className="nowrap">({dateFmt.format(g.rewardClaimedAt)})</span>
                  </span>
                </span>
                <span className={`reward-stamp${justClaimed === g.id ? ' is-new' : ''}`}>받음</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
