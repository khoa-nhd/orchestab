import { describe, expect, it } from 'vitest';
import { discountDowntime, isExempt, planAutopilot } from '../../src/core/autopilot';
import { createInitialState, DEFAULT_VIEW } from '../../src/core/defaults';
import type { AppState, Tab } from '../../src/core/types';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = 100 * DAY;

function mk(id: string, over: Partial<Tab> = {}): Tab {
  return {
    id, groupId: 'u1', url: `https://${id}.test/`, title: id, status: 'open', chromeTabId: 1, windowId: 1, active: false,
    pinned: false, audible: false, dirty: false, neverSleep: false, lastActiveAt: NOW, ...over,
  };
}

/** One workspace, Ungrouped u1 holding the given tabs. */
function world(tabs: Tab[], settings: Partial<AppState['settings']> = {}): AppState {
  let k = 0;
  const s = createInitialState({ now: 0, newId: () => ['w1', 'u1'][k++]! });
  for (const t of tabs) {
    s.tabs[t.id] = t;
    s.groups.u1!.tabIds.push(t.id);
  }
  Object.assign(s.settings, settings);
  return s;
}

const idle = (ms: number, over: Partial<Tab> = {}) => mk('a', { lastActiveAt: NOW - ms, ...over });

describe('planAutopilot', () => {
  it.each([[29 * MIN, false], [30 * MIN, true]])('idle %i sleeps: %s', (ms, sleeps) => {
    const plan = planAutopilot(world([idle(ms)]), NOW);
    expect(plan.sleepIds).toEqual(sleeps ? ['a'] : []);
    expect(plan.inactiveIds).toEqual([]);
  });

  it('only open, non-active tabs sleep', () => {
    const old = 40 * MIN;
    const s = world([
      idle(old, { id: 'open' }), idle(old, { id: 'act', active: true }), idle(old, { id: 'zz', status: 'asleep' }),
      idle(old, { id: 'gh', status: 'ghost' }),
    ]);
    expect(planAutopilot(s, NOW)).toEqual({ sleepIds: ['open'], inactiveIds: [] });
  });

  it.each(['audible', 'pinned', 'dirty', 'tab.neverSleep', 'group.neverSleep', 'domain'])(
    '%s is exempt from sleep and from Inactive',
    (kind) => {
      const over: Partial<Tab> =
        kind === 'audible' ? { audible: true } : kind === 'pinned' ? { pinned: true } : kind === 'dirty' ? { dirty: true }
        : kind === 'tab.neverSleep' ? { neverSleep: true } : {};
      const tab = idle(8 * DAY, over);
      const s = world([tab]);
      if (kind === 'group.neverSleep') s.groups.u1!.neverSleep = true;
      if (kind === 'domain') s.settings.neverSleepDomains = ['a.test'];
      expect(isExempt(s, s.tabs.a!)).toBe(true);
      expect(planAutopilot(s, NOW)).toEqual({ sleepIds: [], inactiveIds: [] });
      // control: the same tab without the exemption is due
      const free = world([idle(8 * DAY)]);
      expect(isExempt(free, free.tabs.a!)).toBe(false);
      expect(planAutopilot(free, NOW).inactiveIds).toEqual(['a']);
    },
  );

  it('domain "github.com" covers gist.github.com but not notgithub.com', () => {
    const s = world([
      idle(40 * MIN, { id: 'gh', url: 'https://github.com/x' }),
      idle(40 * MIN, { id: 'gist', url: 'https://gist.github.com/y' }),
      idle(40 * MIN, { id: 'www', url: 'https://www.github.com/z' }),
      idle(40 * MIN, { id: 'not', url: 'https://notgithub.com/' }),
      idle(40 * MIN, { id: 'bad', url: 'not a url' }),
    ], { neverSleepDomains: ['GitHub.com'] });
    expect(isExempt(s, s.tabs.gh!)).toBe(true);
    expect(isExempt(s, s.tabs.gist!)).toBe(true);
    expect(isExempt(s, s.tabs.www!)).toBe(true);
    expect(isExempt(s, s.tabs.not!)).toBe(false);
    expect(isExempt(s, s.tabs.bad!)).toBe(false);
    expect(planAutopilot(s, NOW).sleepIds).toEqual(['not', 'bad']);
  });

  it('open, asleep and ghost tabs go Inactive after 7 days', () => {
    const old = 7 * DAY;
    const s = world([
      idle(old, { id: 'o' }), idle(old, { id: 'sl', status: 'asleep' }), idle(old, { id: 'gh', status: 'ghost' }),
      idle(old - 1, { id: 'fresh', status: 'ghost' }), idle(old, { id: 'act', active: true }),
    ]);
    expect(planAutopilot(s, NOW).inactiveIds).toEqual(['o', 'sl', 'gh']);
  });

  it('each automation can be disabled on its own', () => {
    const tabs = () => [idle(8 * DAY, { id: 'old' }), idle(40 * MIN, { id: 'mid' })];
    expect(planAutopilot(world(tabs(), { sleepEnabled: false }), NOW)).toEqual({ sleepIds: [], inactiveIds: ['old'] });
    expect(planAutopilot(world(tabs(), { inactiveEnabled: false }), NOW)).toEqual({ sleepIds: ['old', 'mid'], inactiveIds: [] });
    expect(planAutopilot(world(tabs(), { sleepEnabled: false, inactiveEnabled: false }), NOW)).toEqual({ sleepIds: [], inactiveIds: [] });
  });

  it('a lastActiveAt in the future yields nothing', () => {
    const s = world([mk('a', { lastActiveAt: NOW + 5 * DAY }), mk('b', { lastActiveAt: NOW + 1 })]);
    expect(planAutopilot(s, NOW)).toEqual({ sleepIds: [], inactiveIds: [] });
  });

  it('a tab due for both is listed only in inactiveIds', () => {
    const s = world([idle(8 * DAY, { id: 'both' }), idle(40 * MIN, { id: 'only' })]);
    expect(planAutopilot(s, NOW)).toEqual({ sleepIds: ['only'], inactiveIds: ['both'] });
  });

  it('uses the configured thresholds, in state order across workspaces, without mutating', () => {
    const s = world([idle(11 * MIN, { id: 'p' })], { sleepAfterMinutes: 10, inactiveAfterDays: 2 });
    s.workspaces.w2 = {
      id: 'w2', name: 'Two', ungroupedId: 'u2', inactiveTabIds: [],
      boards: { tabs: [[{ kind: 'group', id: 'u2' }], [], [], []], frequent: [[], [], [], []] },
    };
    s.groups.u2 = {
      id: 'u2', workspaceId: 'w2', kind: 'ungrouped', title: 'Ungrouped', color: 'grey', tabIds: ['q', 'r'],
      collapsed: false, view: { ...DEFAULT_VIEW }, neverSleep: false,
    };
    s.tabs.q = mk('q', { groupId: 'u2', lastActiveAt: NOW - 3 * DAY });
    s.tabs.r = mk('r', { groupId: 'u2', lastActiveAt: NOW - 11 * MIN });
    s.workspaceOrder = ['w1', 'w2'];
    const before = structuredClone(s);
    expect(planAutopilot(s, NOW)).toEqual({ sleepIds: ['p', 'r'], inactiveIds: ['q'] });
    expect(s).toEqual(before);
  });
});

describe('discountDowntime', () => {
  it('a gap of more than 5 minutes moves the last use of every tab forward by the gap', () => {
    const s = world([mk('a', { lastActiveAt: NOW - DAY }), mk('b', { status: 'ghost', lastActiveAt: NOW - 3 * DAY }), mk('c', { status: 'inactive', lastActiveAt: NOW - 9 * DAY })]);
    const before = structuredClone(s);
    const later = NOW + 7 * DAY;
    const r = discountDowntime(s, NOW, later);
    expect(['a', 'b', 'c'].map((id) => later - r.tabs[id]!.lastActiveAt)).toEqual([DAY, 3 * DAY, 9 * DAY]);
    expect(s).toEqual(before);
  });

  it.each([[5 * MIN], [MIN], [0], [-DAY]])('a gap of %i ms changes nothing', (gap) => {
    const s = world([mk('a', { lastActiveAt: NOW - DAY })]);
    expect(discountDowntime(s, NOW, NOW + gap)).toBe(s);
  });

  it('never puts a last use in the future', () => {
    const s = world([mk('a', { lastActiveAt: NOW + DAY })]);
    expect(discountDowntime(s, NOW, NOW + 2 * DAY).tabs.a!.lastActiveAt).toBe(NOW + 2 * DAY);
  });

  it('a tab restored after a 7-day absence does not go Inactive at the first tick', () => {
    const s = world([mk('a', { lastActiveAt: NOW - 2 * DAY })]);
    const later = NOW + 7 * DAY + MIN;
    expect(planAutopilot(s, later).inactiveIds).toEqual(['a']); // as it was
    expect(planAutopilot(discountDowntime(s, NOW, later), later).inactiveIds).toEqual([]);
  });
});
