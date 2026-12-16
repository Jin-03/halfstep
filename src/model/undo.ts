/**
 * 실행 취소·다시 실행 스택 (각각 최대 30).
 * 앱이 쓰는 undoStack은 DB(undoState)에도 저장해, 앱을 닫았다 열어도 설정의 "되돌리기"에서 쓸 수 있다 (2026-12-14).
 * 쓰기 직전에 대상 목표의 goal 행과 steps 전체를 스냅샷하고,
 * 되돌릴 때 그 목표의 steps를 지운 뒤 스냅샷으로 복원한다. (celebratedAt, rewardClaimedAt은 지금 값 유지)
 * 되돌리기 직전 상태는 다시 실행 스택에 쌓고, 새 쓰기가 생기면 다시 실행 스택을 비운다.
 */
import { db, type Goal, type StepRow } from '../db/schema';

export const UNDO_LIMIT = 30;

interface Snapshot {
  label: string;
  /** 무엇에 한 작업인지 (단계 이름). 2026-12-16 이전 기록에는 없다 */
  detail?: string;
  goalId: string;
  /** 그 시점의 목표 행. 목표가 없던 시점(새로 만들기 전)이면 null → 복원하면 목표 삭제 */
  goal: Goal | null;
  steps: StepRow[];
}

/** 설정 화면에 보여 줄 기록 한 줄 */
export interface UndoEntry {
  label: string;
  /** 단계 이름 */
  detail?: string;
  goalId: string;
  /** 그 시점의 목표 제목 (새로 만들기 전이면 없음) */
  goalTitle?: string;
}

export interface UndoResult {
  label: string;
  detail?: string;
  goalId: string;
  /** 복원한 뒤 목표가 있는지 */
  goalExists: boolean;
}

type Listener = () => void;

export class UndoStack {
  private stack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private listeners = new Set<Listener>();
  private entriesCache: UndoEntry[] = [];

  /** @param persist true면 바뀔 때마다 DB에 저장한다 (load()로 불러온다) */
  constructor(private persist = false) {}

  /** 저장해 둔 기록을 불러온다. 불러오기 전에 쌓인 기록은 뒤에 둔다 */
  async load(): Promise<void> {
    if (!this.persist) return;
    const saved = await db.undoState.get('stack');
    if (!saved) return;
    this.stack = [...(saved.stack as Snapshot[]), ...this.stack].slice(-UNDO_LIMIT);
    this.redoStack = [...(saved.redo as Snapshot[]), ...this.redoStack].slice(-UNDO_LIMIT);
    this.emit();
  }

  private async save(): Promise<void> {
    if (!this.persist) return;
    await db.undoState.put({ key: 'stack', stack: this.stack, redo: this.redoStack });
  }

  /** 기존 목표에 대한 쓰기를 실행하고, 성공하면 쓰기 전 상태를 스택에 쌓는다. */
  async record<T>(label: string, goalId: string, write: () => Promise<T>, detail?: string): Promise<T> {
    const before = await snapshot(label, goalId, detail);
    const result = await write();
    this.push(before);
    await this.save();
    return result;
  }

  /** 새 목표 만들기. 되돌리면 그 목표를 삭제한다. */
  async recordCreate(label: string, create: () => Promise<string>, detail?: string): Promise<string> {
    const goalId = await create();
    this.push({ label, ...(detail ? { detail } : {}), goalId, goal: null, steps: [] });
    await this.save();
    return goalId;
  }

  /** 새 쓰기: 실행 취소에 쌓고 다시 실행은 비운다 */
  private push(snap: Snapshot) {
    pushLimited(this.stack, snap);
    this.redoStack = [];
    this.emit();
  }

  /** 가장 최근 쓰기를 되돌린다. @returns 되돌린 작업의 이름과 목표 id, 없으면 null */
  undo(): Promise<UndoResult | null> {
    return this.move(this.stack, this.redoStack);
  }

  /** 가장 최근에 되돌린 작업을 다시 한다. @returns 다시 한 작업의 이름과 목표 id, 없으면 null */
  redo(): Promise<UndoResult | null> {
    return this.move(this.redoStack, this.stack);
  }

  /** from에서 꺼낸 스냅샷으로 복원하고, 복원 직전 상태를 to에 쌓는다 */
  private async move(from: Snapshot[], to: Snapshot[]): Promise<UndoResult | null> {
    const snap = from.pop();
    if (!snap) return null;
    const current = await snapshot(snap.label, snap.goalId, snap.detail);
    await restore(snap);
    pushLimited(to, current);
    this.emit();
    await this.save();
    return { label: snap.label, ...(snap.detail ? { detail: snap.detail } : {}), goalId: snap.goalId, goalExists: snap.goal !== null };
  }

  get size(): number {
    return this.stack.length;
  }

  peekLabel(): string | null {
    return this.stack.at(-1)?.label ?? null;
  }

  peekRedoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  clear(): void {
    this.stack = [];
    this.redoStack = [];
    this.emit();
    void this.save().catch(console.error);
  }

  /** 되돌릴 수 있는 기록 (최근 것이 앞). 같은 배열을 돌려주므로 useSyncExternalStore에 바로 쓸 수 있다 */
  entries(): UndoEntry[] {
    return this.entriesCache;
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private emit() {
    this.entriesCache = [...this.stack].reverse().map((s) => ({
      label: s.label,
      goalId: s.goalId,
      ...(s.detail ? { detail: s.detail } : {}),
      ...(s.goal ? { goalTitle: s.goal.title } : {}),
    }));
    for (const fn of this.listeners) fn();
  }
}

function pushLimited(stack: Snapshot[], snap: Snapshot) {
  stack.push(snap);
  if (stack.length > UNDO_LIMIT) stack.shift();
}

async function snapshot(label: string, goalId: string, detail?: string): Promise<Snapshot> {
  return db.transaction('r', db.goals, db.steps, async () => ({
    label,
    ...(detail ? { detail } : {}),
    goalId,
    goal: (await db.goals.get(goalId)) ?? null,
    steps: await db.steps.where('goalId').equals(goalId).toArray(),
  }));
}

function restore(snap: Snapshot): Promise<void> {
  return db.transaction('rw', db.goals, db.steps, async () => {
    const current = await db.goals.get(snap.goalId);
    await db.steps.where('goalId').equals(snap.goalId).delete();
    if (snap.goal) {
      // 축하·보상 기록은 되돌리지 않는다: 이미 받은 보상을 다시 받게 되지 않게
      const { celebratedAt, rewardClaimedAt } = current ?? snap.goal;
      const { celebratedAt: _c, rewardClaimedAt: _r, ...rest } = snap.goal;
      await db.goals.put({
        ...rest,
        ...(celebratedAt ? { celebratedAt } : {}),
        ...(rewardClaimedAt ? { rewardClaimedAt } : {}),
      });
      await db.steps.bulkPut(snap.steps);
    } else {
      await db.goals.delete(snap.goalId);
    }
  });
}

export const undoStack = new UndoStack(true);
