import { sessionMinutes } from '../db/ops';
import type { WorkSession } from '../db/schema';

export interface LogRow {
  session: WorkSession;
  /** 끝난 시각을 알면 걸린 분 */
  minutes?: number;
}
export interface LogDay {
  /** 그날 0시 (로컬 시간) */
  day: number;
  rows: LogRow[];
  /** 끝난 시각을 아는 기록의 합 */
  minutes: number;
}

const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** 기록을 날짜별로 묶는다. 최근 날짜·최근 시각이 먼저 */
export function groupByDay(sessions: WorkSession[]): LogDay[] {
  const days = new Map<number, LogDay>();
  for (const s of [...sessions].sort((a, b) => b.startedAt - a.startedAt)) {
    const key = startOfDay(s.startedAt);
    let day = days.get(key);
    if (!day) days.set(key, (day = { day: key, rows: [], minutes: 0 }));
    const minutes = sessionMinutes(s);
    day.rows.push({ session: s, ...(minutes !== undefined ? { minutes } : {}) });
    day.minutes += minutes ?? 0;
  }
  return [...days.values()];
}

/** 최근 7일(오늘 포함) 동안 시작한 날 수와 시간 합 */
export function weekSummary(sessions: WorkSession[], now = Date.now()): { days: number; minutes: number } {
  const from = startOfDay(now) - 6 * 86_400_000;
  const recent = sessions.filter((s) => s.startedAt >= from);
  return {
    days: new Set(recent.map((s) => startOfDay(s.startedAt))).size,
    minutes: recent.reduce((sum, s) => sum + (sessionMinutes(s) ?? 0), 0),
  };
}
