import { useCallback, useEffect, useMemo, useState } from 'react';
import { useGoalSummaries, useGoals } from './db/hooks';
import type { Goal } from './db/schema';
import { homeState, splitGoals, splitRewards } from './model/goals';
import { setSetting, useSetting } from './db/settings';
import { markCelebrated } from './db/ops';
import { Celebration } from './reward/Celebration';
import { navigate, routeToHash, section, useRoute, type Route } from './router';
import { dismissUpdate, reloadToUpdate, useUpdateAvailable } from './pwa';
import { ActionsProvider, useActions } from './ui/actions';
import { AiSettings } from './ui/AiSettings';
import { DataSettings } from './ui/DataSettings';
import { DisplaySettings } from './ui/DisplaySettings';
import { EditToggle } from './ui/EditToggle';
import { HistorySettings } from './ui/HistorySettings';
import { SessionLog } from './ui/SessionLog';
import { ActiveGoals, Archive } from './ui/GoalLists';
import { GoalView } from './ui/GoalView';
import { Home } from './ui/Home';
import { NewGoal } from './ui/NewGoal';
import { Rewards } from './ui/Rewards';
import { SettingsList } from './ui/SettingsList';
import { Sidebar } from './ui/Sidebar';
import { TemplateEditor, TemplateList } from './ui/TemplateSettings';
import { useScrolledPastHeading } from './ui/useScrolledPastHeading';
import './styles.css';

export default function App() {
  // 되돌린 뒤: 되살아난 목표의 페이지로
  const onUndone = useCallback((goalId: string, goalExists: boolean) => {
    if (goalExists) navigate({ name: 'goal', id: goalId });
  }, []);
  return (
    <ActionsProvider onUndone={onUndone}>
      <Shell />
    </ActionsProvider>
  );
}

const TITLES: Record<Route['name'], string> = {
  home: '반걸음',
  goals: '진행 중인 일',
  goal: '진행 중인 일',
  new: '새 목표',
  archive: '완료된 일 보관함',
  rewards: '보상',
  log: '해 본 기록',
  settings: '설정',
  ai: 'AI 설정',
  templates: '템플릿 설정',
  template: '템플릿 설정',
  data: '백업과 저장 공간',
  display: '화면 설정',
  history: '되돌리기',
};

function Shell() {
  const route = useRoute();
  const goals = useGoals();
  const summaries = useGoalSummaries();
  const { undo, redo, toast, dismiss } = useActions();
  const updateAvailable = useUpdateAvailable();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 일 페이지의 편집 모드. 버튼이 맨 위 줄에도 있어서 여기서 들고 있는다. 저장하지 않고, 페이지를 옮기면 끝난다
  const [editing, setEditing] = useState(false);

  const split = useMemo(() => (goals && summaries ? splitGoals(goals, summaries) : null), [goals, summaries]);
  const rewards = useMemo(() => splitRewards(goals ?? [], split?.completed ?? []), [goals, split]);
  const goalDone = route.name === 'goal' && !!split?.completed.some((g) => g.id === route.id);
  const title = goalDone ? '완료된 일' : TITLES[route.name];
  // 휴대폰 맨 위 줄: 본문에 큰 제목이 보이는 동안은 비워 두고, 내려서 안 보이면 나타난다 (2026-12-16). 홈은 늘 "반걸음"
  const goal = route.name === 'goal' ? goals?.find((g) => g.id === route.id) : undefined;
  const barTitle = route.name === 'goal' ? (goal?.title ?? '') : title;
  const pastHeading = useScrolledPastHeading(`${route.name}:${'id' in route ? route.id : ''}`);
  const showBarTitle = route.name === 'home' || pastHeading;

  // 화면이 바뀌면 서랍과 편집 모드를 닫고 맨 위로
  useEffect(() => {
    setDrawerOpen(false);
    setEditing(false);
    window.scrollTo(0, 0);
  }, [route.name, 'id' in route ? route.id : null]);

  useEffect(() => {
    document.title = route.name === 'home' ? '반걸음' : `${title} - 반걸음`;
  }, [route.name, title]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawerOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  if (!goals || !summaries || !split) return <p className="loading">불러오는 중...</p>;

  return (
    <div className={`app ${drawerOpen ? 'drawer-open' : ''}`}>
      <header className="topbar">
        <button
          type="button"
          className="icon-btn menu-btn"
          aria-label="메뉴 열기"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
        >
          {/* 글자(☰)는 글꼴마다 높이가 달라 제목과 어긋나므로 그림으로 그린다 */}
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M1 4h18M1 10h18M1 16h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
        <span className={`topbar-title ${showBarTitle ? '' : 'is-hidden'}`}>{barTitle}</span>
        {goal && <EditToggle className="in-topbar" editing={editing} onChange={setEditing} />}
        {/* 실행 취소·다시 실행 버튼은 설정 > 되돌리기로 옮겼다 (2026-12-14) */}
      </header>

      <div className="backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      <Sidebar
        route={route}
        goalDone={goalDone}
        counts={{ active: split.active.length, completed: split.completed.length, rewards: rewards.pending.length }}
        onNavigate={() => setDrawerOpen(false)}
      />

      <main className={`main main-${route.name}`}>
        {section(route) === 'settings' && route.name !== 'settings' && <BackLink route={route} />}
        <Page route={route} editing={editing} onEditing={setEditing} goals={goals} active={split.active} completed={split.completed} rewards={rewards} summaries={summaries} />
      </main>

      <div className="toast-area" aria-live="polite">
        {updateAvailable && (
          <div className="toast update" role="status">
            <span>새 버전이 있어요</span>
            <button type="button" onClick={reloadToUpdate}>
              새로고침
            </button>
            <button type="button" className="toast-close" aria-label="나중에" title="나중에" onClick={dismissUpdate}>
              ×
            </button>
          </div>
        )}
        {toast && (
          <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
            <span>{toast.text}</span>
            {toast.canUndo && (
              <button
                type="button"
                onClick={() => {
                  dismiss();
                  if (toast.onUndo) toast.onUndo();
                  else void undo();
                }}
              >
                실행 취소
              </button>
            )}
            {toast.canRedo && (
              <button
                type="button"
                onClick={() => {
                  dismiss();
                  void redo();
                }}
              >
                다시 실행
              </button>
            )}
            <button type="button" className="toast-close" aria-label="알림 닫기" onClick={dismiss}>
              ×
            </button>
          </div>
        )}
      </div>

      <Celebration onDismissGoal={(id) => void markCelebrated(id).catch(console.error)} />
    </div>
  );
}

function Page({
  route,
  editing,
  onEditing,
  goals,
  active,
  completed,
  rewards,
  summaries,
}: {
  route: Route;
  editing: boolean;
  onEditing: (next: boolean) => void;
  goals: Goal[];
  active: Goal[];
  completed: Goal[];
  rewards: ReturnType<typeof splitRewards>;
  summaries: Parameters<typeof Archive>[0]['summaries'];
}) {
  switch (route.name) {
    case 'home':
      return <HomePage goals={goals} active={active} completed={completed} summaries={summaries} />;
    case 'goals':
      return <ActiveGoals goals={active} summaries={summaries} />;
    case 'goal': {
      const goal = goals.find((g) => g.id === route.id);
      return goal ? <GoalView key={goal.id} goal={goal} editing={editing} onEditing={onEditing} /> : <GoalGone />;
    }
    case 'new':
      return (
        <NewGoal
          onCreated={(id) => navigate({ name: 'goal', id }, { replace: true })}
          onCancel={() => (history.length > 1 ? history.back() : navigate({ name: 'goals' }))}
        />
      );
    case 'archive':
      return <Archive goals={completed} summaries={summaries} />;
    case 'rewards':
      return <Rewards {...rewards} />;
    case 'log':
      return <SessionLog />;
    case 'settings':
      return <SettingsList />;
    case 'ai':
      return <AiSettings />;
    case 'templates':
      return <TemplateList />;
    case 'data':
      return <DataSettings />;
    case 'display':
      return <DisplaySettings />;
    case 'history':
      return <HistorySettings />;
    case 'template':
      return <TemplateEditor key={`${route.id}:${route.from ?? ''}`} id={route.id} from={route.from} />;
  }
}

function HomePage({
  goals,
  active,
  completed,
  summaries,
}: {
  goals: Goal[];
  active: Goal[];
  completed: Goal[];
  summaries: Parameters<typeof Archive>[0]['summaries'];
}) {
  const pinned = useSetting('pinnedGoalId');
  const state = useMemo(() => (pinned === undefined ? null : homeState(goals, summaries, pinned)), [goals, summaries, pinned]);
  // 고정한 일이 없으면 지금 보여 주는 일을 고정한다. 그 뒤로는 다 끝내거나 다른 일을 고를 때까지 바뀌지 않는다.
  const autoPinId = state?.kind === 'focus' && state.autoPin ? state.goal.id : null;
  useEffect(() => {
    if (autoPinId) void setSetting('pinnedGoalId', autoPinId);
  }, [autoPinId]);
  if (!state) return null;
  return <Home state={state} active={active} summaries={summaries} completedCount={completed.length} />;
}

/** 설정 안 화면에서 한 단계 위로: 템플릿 편집은 템플릿 설정으로, 나머지는 설정 목록으로 (2026-12-16) */
function BackLink({ route }: { route: Route }) {
  const up: Route = route.name === 'template' ? { name: 'templates' } : { name: 'settings' };
  return (
    <a className="back-link" href={routeToHash(up)}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {TITLES[up.name]}
    </a>
  );
}

/** 삭제된 목표의 주소로 들어왔을 때 */
function GoalGone() {
  return (
    <section className="list-page">
      <p className="empty">이 일을 찾을 수 없어요. 삭제되었을 수 있어요.</p>
      <a href="#/goals">진행 중인 일 목록으로</a>
    </section>
  );
}
