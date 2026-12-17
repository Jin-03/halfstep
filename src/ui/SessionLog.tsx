import { useSessionLog } from '../db/hooks';
import { groupByDay, weekSummary } from '../model/sessionLog';
import { goalHref } from '../router';
import { formatClock, formatClockRange, formatMinutes } from './format';

/**
 * 해 본 기록 (2026-12-14): "시작하기"를 누를 때마다 생기는 기록을 날짜별로 보여 준다.
 * 한 단계를 여러 번에 나눠 하면 줄도 여러 개. 끝난 시각을 모르는 기록(오래 열어 둔 것)은 시간 합에서 뺀다.
 */
export function SessionLog() {
  const log = useSessionLog();
  if (!log) return null;
  const { sessions, stepTitle, goalTitle } = log;
  const week = weekSummary(sessions);
  const days = groupByDay(sessions);

  return (
    <section className="session-log">
      <h1>해 본 기록</h1>
      {sessions.length === 0 ? (
        <p className="hint">아직 기록이 없어요. "시작하기"를 누르면 시작한 시각과 끝낸 시각이 여기에 남아요.</p>
      ) : (
        <>
          <p className="log-week">
            최근 7일 동안 <strong>{week.days}일</strong> 시작했어요
            {week.minutes > 0 && <> <span className="nowrap">(실제 {formatMinutes(week.minutes)})</span></>}
          </p>
          {days.map((d) => (
            <div key={d.day}>
              <h2 className="list-heading">
                {dayLabel(d.day)}
                {d.minutes > 0 && <span className="meta log-day-total"> {formatMinutes(d.minutes)}</span>}
              </h2>
              <ul className="log-list" role="list">
                {d.rows.map(({ session: s, minutes }) => {
                  const goal = goalTitle.get(s.goalId);
                  return (
                    <li key={s.id}>
                      <span className="log-time">
                        {s.endedAt === undefined ? formatClock(s.startedAt) : formatClockRange(s.startedAt, s.endedAt)}
                      </span>
                      <span className="log-body">
                        <span className="log-step">{stepTitle.get(s.stepId) ?? '(지운 단계)'}</span>
                        <span className="meta">
                          {goal ? <a href={goalHref(s.goalId)}>{goal}</a> : '(지운 일)'}
                        </span>
                      </span>
                      <span className={`log-outcome is-${s.outcome ?? 'open'}`}>
                        {s.outcome === 'done' ? '끝냄' : s.outcome === 'paused' ? '여기까지' : '하는 중'}
                        {minutes !== undefined && s.outcome && <span className="meta"> {minutes < 1 ? '1분 미만' : formatMinutes(minutes)}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <p className="hint small">끝난 시각을 모르는 기록(시작해 두고 오래 지난 것)은 시간 합에 넣지 않아요.</p>
        </>
      )}
    </section>
  );
}

function dayLabel(day: number, now = Date.now()): string {
  const d = new Date(day);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - day) / 86_400_000);
  const weekday = d.toLocaleDateString('ko-KR', { weekday: 'short' });
  const date = `${d.getMonth() + 1}월 ${d.getDate()}일 (${weekday})`;
  if (diff === 0) return `오늘 ${date}`;
  if (diff === 1) return `어제 ${date}`;
  return d.getFullYear() === today.getFullYear() ? date : `${d.getFullYear()}년 ${date}`;
}
