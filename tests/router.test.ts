import { describe, expect, it } from 'vitest';
import { parseRoute, routeToHash, section, type Route } from '../src/router';

describe('주소', () => {
  const cases: [string, Route][] = [
    ['', { name: 'home' }],
    ['#/', { name: 'home' }],
    ['#/goals', { name: 'goals' }],
    ['#/goal/abc-1', { name: 'goal', id: 'abc-1' }],
    ['#/new', { name: 'new' }],
    ['#/archive', { name: 'archive' }],
    ['#/rewards', { name: 'rewards' }],
    ['#/log', { name: 'log' }],
    ['#/settings', { name: 'settings' }],
    ['#/settings/ai', { name: 'ai' }],
    ['#/settings/templates', { name: 'templates' }],
    ['#/settings/templates/new?from=exam', { name: 'template', id: 'new', from: 'exam' }],
    ['#/settings/templates/t1', { name: 'template', id: 't1' }],
  ];
  it.each(cases)('%s', (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
    if (hash.length > 2) expect(routeToHash(route)).toBe(hash);
  });

  it('메뉴: 진행 중인 일은 진행 중인 일, 다 끝낸 일은 보관함', () => {
    expect(section({ name: 'goal', id: 'a' })).toBe('goals');
    expect(section({ name: 'goal', id: 'a' }, true)).toBe('archive');
    expect(section({ name: 'rewards' })).toBe('rewards');
    expect(section({ name: 'template', id: 'new' })).toBe('settings');
  });

  it('모르는 주소는 홈, 빠진 id는 목록', () => {
    expect(parseRoute('#/nope')).toEqual({ name: 'home' });
    expect(parseRoute('#/goal/')).toEqual({ name: 'goals' });
  });
});
