import { beforeEach, expect, it } from 'vitest';
import { applyImport, exportBackup, parseBackup } from '../src/db/backup';
import { createGoal, pauseSession, resolveStaleSession, sessionMinutes, setClock, setDone, startSession } from '../src/db/ops';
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
