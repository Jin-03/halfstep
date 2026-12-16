import { beforeEach, describe, expect, it } from 'vitest';
import { formatClockRange } from '../src/ui/format';
import { applyImport, exportBackup, parseBackup } from '../src/db/backup';
import { actualMinutes, addSteps, createGoal, deleteGoal, deleteStep, indentStep, pauseSession, resolveStaleSession, sessionMinutes, setClock, setDone, staleAfterMs, startSession } from '../src/db/ops';
import { db } from '../src/db/schema';
import { UndoStack } from '../src/model/undo';

let now = 0;
setClock(() => now);

beforeEach(async () => {
  now = 0;
  await Promise.all([db.goals.clear(), db.steps.clear(), db.sessions.clear(), db.undoState.clear()]);
});

async function goal() {
  const id = await createGoal({ title: '토익', steps: [{ title: '앱 설치' }, { title: '파트 1 풀기' }] });
  const [a, b] = (await db.steps.where('goalId').equals(id).sortBy('order')).map((s) => s.id);
  return { id, a, b };
}

it('시작은 한 번에 하나: 다른 단계를 시작하면 앞의 기록은 여기까지로 닫힌다', async () => {
  const g = await goal();
  now = 60_000;
  const first = await startSession(g.id, g.a);
  now = 10 * 60_000;
  await startSession(g.id, g.b);
  expect(await db.sessions.get(first)).toMatchObject({ outcome: 'paused', endedAt: 10 * 60_000 });
  expect(await db.sessions.filter((s) => !s.outcome).count()).toBe(1);
});

it('끝냈어요: 단계를 끝내면 하던 기록이 끝난 시각과 함께 닫힌다', async () => {
  const g = await goal();
  const s = await startSession(g.id, g.a);
  now = 25 * 60_000;
  await setDone(g.a, true);
  const row = (await db.sessions.get(s))!;
  expect(row).toMatchObject({ outcome: 'done', endedAt: 25 * 60_000 });
  expect(sessionMinutes(row)).toBe(25);
});

it('여기까지, 오래된 기록에 답하기 (끝난 시각은 모름)', async () => {
  const g = await goal();
  const s1 = await startSession(g.id, g.a);
  now = 5 * 60_000;
  await pauseSession(s1);
  expect(await db.sessions.get(s1)).toMatchObject({ outcome: 'paused', endedAt: 5 * 60_000 });

  const s2 = await startSession(g.id, g.a);
  await resolveStaleSession(s2, 'done');
  const row = (await db.sessions.get(s2))!;
  expect(row.outcome).toBe('done');
  expect(sessionMinutes(row)).toBeUndefined();
  expect((await db.steps.get(g.a))!.doneAt).not.toBeNull();
});

it('하던 단계가 지워지거나 묶음이 되면 기록을 여기까지로 닫는다', async () => {
  const open = () => db.sessions.filter((s) => !s.outcome).count();
  for (const remove of [(g: { a: string }) => deleteStep(g.a), (g: { id: string }) => deleteGoal(g.id), (g: { b: string }) => indentStep(g.b)]) {
    now = 0;
    const g = await goal();
    const s = await startSession(g.id, g.a);
    now = 5 * 60_000;
    await remove(g);
    expect(await db.sessions.get(s)).toMatchObject({ outcome: 'paused', endedAt: 5 * 60_000 });
    expect(await open()).toBe(0);
  }
});

it('백업에 기록이 들어가고, 가져오면 닫힌 기록으로 들어온다', async () => {
  const g = await goal();
  await startSession(g.id, g.a);
  const text = JSON.stringify(await exportBackup());
  await Promise.all([db.goals.clear(), db.steps.clear(), db.sessions.clear()]);
  await applyImport(parseBackup(text));
  const rows = await db.sessions.toArray();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ goalId: g.id, stepId: g.a, outcome: 'paused' });
});

it('실행 취소 기록은 저장해 두었다가 다시 불러온다', async () => {
  const g = await goal();
  const saved = new UndoStack(true);
  await saved.record('완료', g.id, () => setDone(g.a, true));
  const loaded = new UndoStack(true);
  await loaded.load();
  expect(loaded.entries()).toEqual([{ label: '완료', goalId: g.id, goalTitle: '토익' }]);
  await loaded.undo();
  expect((await db.steps.get(g.a))!.doneAt).toBeNull();
});

it('해 본 기록: 날짜별로 묶고, 끝난 시각을 아는 기록만 시간에 더한다', async () => {
  const { groupByDay, weekSummary } = await import('../src/model/sessionLog');
  const day = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const rows = [
    { id: '1', goalId: 'g', stepId: 'a', startedAt: day(13, 20), endedAt: day(13, 20, 15), outcome: 'paused' as const },
    { id: '2', goalId: 'g', stepId: 'a', startedAt: day(14, 9), endedAt: day(14, 9, 20), outcome: 'done' as const },
    { id: '3', goalId: 'g', stepId: 'b', startedAt: day(14, 21), outcome: 'done' as const },
  ];
  const days = groupByDay(rows);
  expect(days.map((d) => d.rows.map((r) => r.session.id))).toEqual([['3', '2'], ['1']]);
  expect(days.map((d) => d.minutes)).toEqual([20, 15]);
  expect(weekSummary(rows, day(14, 23))).toEqual({ days: 2, minutes: 35 });
});

describe('formatClockRange: 해 본 기록의 시작과 끝 시각', () => {
  const at = (h: number, m: number) => new Date(2026, 11, 16, h, m).getTime();
  it('오전/오후가 같으면 한 번만 쓴다', () => {
    expect(formatClockRange(at(21, 5), at(21, 17))).toBe('오후 9:05 ~ 9:17');
  });
  it('오전에서 오후로 넘어가면 둘 다 쓴다', () => {
    expect(formatClockRange(at(11, 50), at(12, 10))).toBe('오전 11:50 ~ 오후 12:10');
  });
});

describe('오래 지난 기록', () => {
  const MIN = 60_000;

  it('기준: 기본 1시간, 예상 시간의 2배, 길어도 4시간', () => {
    expect([undefined, 10, 30, 50, 120, 600].map((m) => staleAfterMs(m) / MIN)).toEqual([60, 60, 60, 100, 240, 240]);
  });

  it('1시간까지는 걸린 시간을 적고, 넘으면 끝난 시각을 비워 둔다 (단계를 바로 끝내도)', async () => {
    const g = await goal();
    const s1 = await startSession(g.id, g.a);
    now = 60 * MIN;
    await setDone(g.a, true);
    expect(sessionMinutes((await db.sessions.get(s1))!)).toBe(60);

    const s2 = await startSession(g.id, g.b);
    now += 61 * MIN;
    await setDone(g.b, true);
    const row = (await db.sessions.get(s2))!;
    expect(row.outcome).toBe('done');
    expect(row.endedAt).toBeUndefined();
  });

  it('예상 시간이 긴 단계는 더 기다린다', async () => {
    const id = await createGoal({ title: '토익', steps: [{ title: '모의고사', minutes: 120 }] });
    const step = (await db.steps.where('goalId').equals(id).first())!;
    const s = await startSession(id, step.id);
    now = 150 * MIN;
    await setDone(step.id, true);
    expect(sessionMinutes((await db.sessions.get(s))!)).toBe(150);
  });

  it('다른 단계를 시작하거나 여기까지를 눌러도 오래 지난 기록은 비워 둔다', async () => {
    const g = await goal();
    const s1 = await startSession(g.id, g.a);
    now = 5 * 60 * MIN;
    const s2 = await startSession(g.id, g.b);
    now += 5 * 60 * MIN;
    await pauseSession(s2);
    for (const s of [s1, s2]) {
      const row = (await db.sessions.get(s))!;
      expect(row.outcome).toBe('paused');
      expect(row.endedAt).toBeUndefined();
    }
  });

  it('방금까지 했다고 답하면 지금을 끝난 시각으로 적는다', async () => {
    const g = await goal();
    const s = await startSession(g.id, g.a);
    now = 80 * MIN;
    await resolveStaleSession(s, 'done', true);
    expect(sessionMinutes((await db.sessions.get(s))!)).toBe(80);
    expect((await db.steps.get(g.a))!.doneAt).not.toBeNull();
  });

  it('하던 단계를 나누면 기록은 여기까지로 닫힌다', async () => {
    const g = await goal();
    const s = await startSession(g.id, g.a);
    now = 5 * MIN;
    await addSteps(g.id, g.a, [{ title: '스토어 열기' }]);
    expect(await db.sessions.get(s)).toMatchObject({ outcome: 'paused', endedAt: 5 * MIN });
  });

  it('실제 시간 합: 끝난 시각을 아는 기록만, 하나도 없으면 undefined', () => {
    const base = { id: 'x', goalId: 'g', stepId: 's', startedAt: 0 };
    expect(actualMinutes([{ ...base, endedAt: 12 * MIN }, base])).toBe(12);
    expect(actualMinutes([base])).toBeUndefined();
  });
});
