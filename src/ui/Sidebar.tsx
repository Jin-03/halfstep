import { section, type Route } from '../router';

const MAIN = [
  { key: 'home', href: '#/', label: '홈' },
  { key: 'goals', href: '#/goals', label: '진행 중인 일' },
  { key: 'archive', href: '#/archive', label: '완료된 일 보관함' },
  { key: 'rewards', href: '#/rewards', label: '보상' },
  { key: 'log', href: '#/log', label: '해 본 기록' },
] as const;

/** 설정은 "설정" 하나로 묶어 맨 아래에 둔다 [결정 2026-12-16]. 안의 다섯 가지는 SettingsList */
const SETTINGS = { key: 'settings', href: '#/settings', label: '설정' };

export function Sidebar({
  route,
  goalDone,
  counts,
  onNavigate,
}: {
  route: Route;
  /** 보고 있는 일을 다 끝냈는지 */
  goalDone: boolean;
  counts: { active: number; completed: number; rewards: number };
  /** 메뉴를 누른 뒤 (휴대폰 서랍 닫기) */
  onNavigate: () => void;
}) {
  const current = section(route, goalDone);
  const count = (key: string) => (key === 'goals' ? counts.active : key === 'archive' ? counts.completed : key === 'rewards' ? counts.rewards : null);

  const link = (item: { key: string; href: string; label: string }) => {
    const n = count(item.key);
    return (
      <li key={item.key}>
        <a href={item.href} aria-current={current === item.key ? 'page' : undefined} onClick={onNavigate}>
          <span>{item.label}</span>
          {n ? <span className="nav-count">{n}</span> : null}
        </a>
      </li>
    );
  };

  return (
    <nav className="sidebar" aria-label="메뉴">
      <a className="brand" href="#/" onClick={onNavigate}>
        반걸음
      </a>
      <ul className="nav" role="list">
        {MAIN.map(link)}
      </ul>
      <ul className="nav nav-bottom" role="list">
        {link(SETTINGS)}
      </ul>
    </nav>
  );
}
