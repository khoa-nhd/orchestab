import { describe, expect, it } from 'vitest';
import { apply } from '../../src/core/apply';
import { createInitialState, DEFAULT_VIEW } from '../../src/core/defaults';
import { beginSession, ingest, isHiddenUrl, type IngestInfo, type SnapGroup, type Snapshot, type SnapTab } from '../../src/core/ingest';
import { parseBackup, serializeBackup } from '../../src/core/schema';
import type { AppState, Ctx, Group, Result, Tab } from '../../src/core/types';
import { checkInvariants } from './invariants';

const NOW = 5000;
let n = 0;
const ctx: Ctx = { now: NOW, newId: () => `n${++n}` };

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function tab(id: string, groupId: string, chromeTabId: number | undefined, over: Partial<Tab> = {}): Tab {
  return {
    id, groupId, url: `https://${id}.test/`, title: `Title ${id}`, status: 'open', active: false, pinned: false,
    audible: false, dirty: false, neverSleep: false, lastActiveAt: 10,
    ...(chromeTabId === undefined ? {} : { chromeTabId, windowId: 1 }), ...over,
  };
}

function ghost(id: string, groupId: string, chromeTabId?: number, over: Partial<Tab> = {}): Tab {
  const { windowId: _w, ...rest } = tab(id, groupId, chromeTabId, over);
  return { ...rest, status: 'ghost' };
}

function group(id: string, workspaceId: string, tabIds: string[], over: Partial<Group> = {}): Group {
  return {
    id, workspaceId, kind: 'normal', title: `Group ${id}`, color: 'blue', tabIds, collapsed: false,
    view: { ...DEFAULT_VIEW }, neverSleep: false, ...over,
  };
}

/** w1 (active): board [[u1, g1], [g2], [], []]; w2: board [[u2], [], [], []]. No tabs. */
function empty(): AppState {
  let k = 0;
  const s = createInitialState({ now: 0, newId: () => ['w1', 'u1'][k++]! });
  s.groups.g1 = group('g1', 'w1', []);
  s.groups.g2 = group('g2', 'w1', []);
  s.workspaces.w1!.boards.tabs = [[{ kind: 'group', id: 'u1' }, { kind: 'group', id: 'g1' }], [{ kind: 'group', id: 'g2' }], [], []];
  s.workspaces.w2 = {
    id: 'w2', name: 'Second', ungroupedId: 'u2', inactiveTabIds: [],
    boards: { tabs: [[{ kind: 'group', id: 'u2' }], [], [], []], frequent: [[], [], [], []] },
  };
  s.groups.u2 = group('u2', 'w2', [], { kind: 'ungrouped', title: 'Ungrouped', color: 'grey' });
  s.workspaceOrder = ['w1', 'w2'];
  return s;
}

/** `empty()` with the given tabs appended to their groups, in order. */
function withTabs(...tabs: Tab[]): AppState {
  const s = empty();
  for (const t of tabs) {
    s.tabs[t.id] = t;
    s.groups[t.groupId]!.tabIds.push(t.id);
  }
  checkInvariants(s);
  return s;
}

/** `empty()` with one inactive tab z that (wrongly) still has a chromeTabId. */
function withInactive(s: AppState): AppState {
  s.tabs.z = { ...ghost('z', 'u1', 5), status: 'inactive', origin: { groupId: 'g1', title: 'Group g1', color: 'blue', kind: 'normal', index: 0 } };
  s.workspaces.w1!.inactiveTabIds = ['z'];
  return s;
}

/** u1=[e]; g1=[a open and active, b open, c asleep]; g2=[d]; u2=[f]. */
function base(): AppState {
  return withTabs(
    tab('e', 'u1', 6), tab('a', 'g1', 1, { active: true }), tab('b', 'g1', 2), tab('c', 'g1', 3, { status: 'asleep' }),
    tab('d', 'g2', 5), tab('f', 'u2', 7),
  );
}

const isLive = (t: Tab) => t.status === 'open' || t.status === 'asleep';

function snapTab(chromeTabId: number, url: string, over: Partial<SnapTab> = {}): SnapTab {
  return {
    chromeTabId, windowId: 1, index: 0, url, title: `T ${chromeTabId}`, active: false, pinned: false, audible: false,
    discarded: false, chromeGroupId: -1, ...over,
  };
}

/** The snapshot tab that shows exactly what a live state tab already says. */
function same(t: Tab, over: Partial<SnapTab> = {}): SnapTab {
  return snapTab(t.chromeTabId!, t.url, {
    windowId: t.windowId!, title: t.title, active: t.active, pinned: t.pinned, audible: t.audible, discarded: t.status === 'asleep', ...over,
  });
}

const snapOf = (...tabs: SnapTab[]): Snapshot => ({ tabs, groups: [] });
const mirror = (s: AppState): Snapshot => snapOf(...Object.values(s.tabs).filter(isLive).map((t) => same(t)));
const without = (s: AppState, ...ids: number[]) => mirror(s).tabs.filter((t) => !ids.includes(t.chromeTabId));

function check(s: AppState): void {
  checkInvariants(s);
  const parsed = parseBackup(serializeBackup(s));
  expect(parsed.ok ? '' : parsed.error).toBe('');
  const held = Object.values(s.tabs).filter(isLive).map((t) => t.chromeTabId);
  expect(held).not.toContain(undefined);
  expect(new Set(held).size).toBe(held.length);
}

/** Ingests on deep-frozen input and checks invariants, the backup round trip and id uniqueness. */
function run(s: AppState, snap: Snapshot, over: Partial<IngestInfo> = {}, c: Ctx = ctx): Result {
  const info: IngestInfo = { closedByUser: [], replaced: [], startup: false, ...over };
  deepFreeze(s);
  deepFreeze(snap);
  deepFreeze(info);
  const r = ingest(s, snap, info, c);
  check(r.state);
  return r;
}

const STARTUP = { startup: true };
const added = (before: AppState, after: AppState) => Object.values(after.tabs).filter((t) => !before.tabs[t.id]);

describe('importing', () => {
  it('imports first-run tabs into Ungrouped of the active workspace', () => {
    const s = { ...empty(), activeWorkspaceId: 'w2' };
    const r = run(s, snapOf(
      snapTab(11, 'https://one.test/', { active: true, windowId: 3, pinned: true, audible: true }),
      snapTab(12, 'https://two.test/', { discarded: true, title: '' }),
      snapTab(13, 'https://three.test/'),
    ), STARTUP);
    const [one, two, three] = r.state.groups.u2!.tabIds.map((id) => r.state.tabs[id]!);
    expect(r.state.groups.u2!.tabIds).toHaveLength(3);
    expect(one).toEqual({
      id: one!.id, groupId: 'u2', url: 'https://one.test/', title: 'T 11', status: 'open', chromeTabId: 11, windowId: 3,
      active: true, pinned: true, audible: true, dirty: false, neverSleep: false, lastActiveAt: NOW,
    });
    expect(two).toMatchObject({ url: 'https://two.test/', title: '', status: 'asleep', chromeTabId: 12, lastActiveAt: NOW });
    expect(three).toMatchObject({ url: 'https://three.test/', status: 'open', chromeTabId: 13 });
    expect(r.effects).toEqual([]); // newly imported tabs are never discarded
  });

  it('puts a new tab into its opener\'s group, otherwise Ungrouped', () => {
    const s = base();
    const r = run(s, snapOf(
      snapTab(20, 'https://child.test/', { openerTabId: 1 }), snapTab(21, 'https://loose.test/'),
      snapTab(22, 'https://orphan.test/', { openerTabId: 999 }), snapTab(23, 'https://grandchild.test/', { openerTabId: 20 }),
      ...mirror(s).tabs,
    ));
    const ids = (g: string) => r.state.groups[g]!.tabIds.map((id) => r.state.tabs[id]!.chromeTabId);
    expect(ids('g1')).toEqual([1, 2, 3, 20, 23]);
    expect(ids('u1')).toEqual([6, 21, 22]);
  });

  it('an opener that is only a ghost does not attract the new tab', () => {
    const s = withTabs(ghost('x', 'g1', 4));
    const r = run(s, snapOf(snapTab(20, 'https://child.test/', { openerTabId: 4 })));
    expect(added(s, r.state)).toMatchObject([{ groupId: 'u1' }]);
  });

  it('ignores new tabs with a disallowed address', () => {
    const s = base();
    const r = run(s, snapOf(...mirror(s).tabs, snapTab(30, 'javascript:alert(1)'), snapTab(31, ''), snapTab(32, 'data:text/html,x')));
    expect(r.state).toBe(s);
  });

  it('of duplicate chromeTabIds in one snapshot the first wins', () => {
    const s = base();
    const r = run(s, snapOf(snapTab(30, 'https://first.test/'), snapTab(30, 'https://second.test/'), ...mirror(s).tabs));
    expect(added(s, r.state)).toMatchObject([{ url: 'https://first.test/', chromeTabId: 30 }]);
  });
});

describe('updating', () => {
  it('updates url, title, audible, pinned; keeps the last non-empty title', () => {
    const s = base();
    const change = (over: Partial<SnapTab>) => snapOf(...mirror(s).tabs.map((t) => (t.chromeTabId === 2 ? { ...t, ...over } : t)));
    const r = run(s, change({ url: 'https://new.test/', title: 'New', audible: true, pinned: true, windowId: 9 }));
    expect(r.state.tabs.b).toEqual({ ...s.tabs.b, url: 'https://new.test/', title: 'New', audible: true, pinned: true, windowId: 9 });
    const loading = run(r.state, change({ url: 'https://next.test/', title: '' }));
    expect(loading.state.tabs.b).toEqual({ ...s.tabs.b, url: 'https://next.test/', title: 'New' });
    expect(loading.effects).toEqual([]);
  });

  it('maps discarded to asleep', () => {
    const s = base();
    const r = run(s, snapOf(...mirror(s).tabs.map((t) => ({ ...t, discarded: t.chromeTabId === 2 }))));
    expect(r.state.tabs.b).toEqual({ ...s.tabs.b, status: 'asleep' }); // lastActiveAt is kept
    expect(r.state.tabs.c).toEqual({ ...s.tabs.c, status: 'open' });
  });

  it('a live tab matches by chromeTabId whatever its address, and navigating clears dirty', () => {
    const s = withTabs(tab('a', 'g1', 1, { dirty: true }), tab('b', 'g1', 2, { dirty: true }));
    const r = run(s, snapOf(snapTab(1, 'https://elsewhere.test/'), same(s.tabs.b!, { title: 'Same page' })));
    expect(r.state.tabs.a).toMatchObject({ url: 'https://elsewhere.test/', dirty: false, chromeTabId: 1 });
    expect(r.state.tabs.b).toMatchObject({ title: 'Same page', dirty: true });
    expect(added(s, r.state)).toEqual([]);
  });

  it('a disallowed new address on a matched tab keeps the old address and title', () => {
    const s = withTabs(tab('a', 'g1', 1, { dirty: true }));
    const snap = snapOf(snapTab(1, 'data:text/html,x', { title: 'Evil', active: true }));
    const r = run(s, snap);
    expect(r.state.tabs.a).toEqual({ ...s.tabs.a, dirty: false, active: true, lastActiveAt: NOW });
    expect(run(r.state, snap).state).toBe(r.state);
  });

  it('lastActiveAt is set when a tab becomes active and again when it stops being active', () => {
    const at = (now: number): Ctx => ({ ...ctx, now });
    const s = withTabs(tab('a', 'g1', 1), tab('b', 'g1', 2, { lastActiveAt: 3 }));
    const on = snapOf(same(s.tabs.a!, { active: true }), same(s.tabs.b!));
    const off = snapOf(same(s.tabs.a!), same(s.tabs.b!));
    const s1 = run(s, on, {}, at(100)).state;
    expect(s1.tabs.a).toMatchObject({ active: true, lastActiveAt: 100 });
    const s2 = run(s1, on, {}, at(200)).state;
    expect(s2).toBe(s1); // staying active changes nothing
    const s3 = run(s2, off, {}, at(300)).state;
    expect(s3.tabs.a).toMatchObject({ active: false, lastActiveAt: 300 });
    expect(run(s3, off, {}, at(400)).state).toBe(s3);
    expect(s3.tabs.b!.lastActiveAt).toBe(3);
  });

  it('an active tab that disappears was last active now', () => {
    const s = withTabs(tab('a', 'g1', 1, { active: true }), tab('b', 'g1', 2));
    const r = run(s, snapOf());
    expect(r.state.tabs.a).toMatchObject({ status: 'ghost', active: false, lastActiveAt: NOW });
    expect(r.state.tabs.b!.lastActiveAt).toBe(10);
  });

  it('onReplaced keeps the tile', () => {
    const s = base();
    const snap = snapOf(...mirror(s).tabs.map((t) => (t.chromeTabId === 2 ? { ...t, chromeTabId: 52, discarded: true } : t)));
    const r = run(s, snap, { replaced: [[2, 42], [42, 52]] });
    expect(r.state.tabs.b).toEqual({ ...s.tabs.b, chromeTabId: 52, status: 'asleep' });
    expect(added(s, r.state)).toEqual([]);
    // Also during startup, and with a new address.
    const moved = snapOf(...snap.tabs.map((t) => (t.chromeTabId === 52 ? { ...t, url: 'https://n.test/' } : t)));
    const r2 = run(s, moved, { replaced: [[2, 52]], ...STARTUP });
    expect(r2.state.tabs.b).toMatchObject({ chromeTabId: 52, url: 'https://n.test/' });
    expect(added(s, r2.state)).toEqual([]);
  });

  it('onReplaced followed by a user close removes the tile', () => {
    const s = base();
    const r = run(s, snapOf(...without(s, 2)), { replaced: [[2, 52]], closedByUser: [52] });
    expect(r.state.tabs.b).toBeUndefined();
  });

  it('onReplaced on a ghost lets it reconnect under the new id with its address', () => {
    const s = withTabs(ghost('x', 'g1', 4));
    const r = run(s, snapOf(snapTab(44, 'https://x.test/')), { replaced: [[4, 44]] });
    expect(r.state.tabs.x).toMatchObject({ status: 'open', chromeTabId: 44 });
    expect(added(s, r.state)).toEqual([]);
  });

  it('a replacement whose new id another live tile already holds does not duplicate the id', () => {
    const s = base();
    const r = run(s, snapOf(...without(s, 2)), { replaced: [[2, 5]] });
    expect(r.state.tabs.d).toEqual(s.tabs.d);
    expect(r.state.tabs.b).toMatchObject({ status: 'ghost', groupId: 'g1' });
  });

  it('a replacement takes the new id away from a ghost that still remembers it', () => {
    const s = withTabs(tab('a', 'g1', 1), ghost('x', 'g1', 4));
    const r = run(s, snapOf(), { replaced: [[1, 4]] });
    expect(r.state.tabs.a).toEqual(ghost('a', 'g1', 4));
    expect(r.state.tabs.x).toEqual(ghost('x', 'g1'));
  });

  it('two live tiles with one chromeTabId: one keeps it, the other becomes a ghost', () => {
    const s = withTabs(tab('a', 'g1', 1), tab('b', 'g1', 1));
    const r = run(s, snapOf(same(s.tabs.a!)));
    expect(r.state.tabs.a).toEqual(s.tabs.a);
    expect(r.state.tabs.b).toEqual(ghost('b', 'g1'));
  });

  it('is idempotent: ingesting the same snapshot twice returns an equal state and no effects', () => {
    const s = withTabs(tab('a', 'g1', 1, { active: true }), ghost('b', 'g1', 2), ghost('c', 'g2'), tab('d', 'g2', 4));
    const snap = snapOf(
      snapTab(2, 'https://b.test/', { active: true }), snapTab(9, 'https://c.test/'), snapTab(10, 'https://new.test/', { title: '' }),
      snapTab(1, 'https://a.test/'),
    );
    for (const startup of [true, false]) {
      const over = { startup, closedByUser: [4], replaced: [[1, 1]] as [number, number][], hidden: [77] };
      const first = run(s, snap, over);
      expect(first.state).not.toBe(s);
      const second = run(first.state, snap, over, { ...ctx, now: NOW + 1 });
      expect(second.state).toBe(first.state);
      expect(second.effects).toEqual([]);
    }
  });

  it('returns the identical state when nothing changed', () => {
    const s = base();
    expect(run(s, mirror(s)).state).toBe(s);
    expect(run(s, mirror(s)).effects).toEqual([]);
    expect(run(s, mirror(s), STARTUP).state).toBe(s);
  });
});

describe('closing', () => {
  it('a user-closed tab disappears and is undoable', () => {
    const s = base();
    const r = run(s, snapOf(...without(s, 2)), { closedByUser: [2] });
    expect(r.state.tabs.b).toBeUndefined();
    expect(r.state.groups.g1!.tabIds).toEqual(['a', 'c']);
    expect(r.effects).toEqual([]);
    // The same entry as closing from the app.
    const viaApp = apply(s, { type: 'closeTabs', tabIds: ['b'] }, ctx).state;
    expect({ ...r.state.undo[0], id: '' }).toEqual({ ...viaApp.undo[0], id: '' });
    expect(r.state.undo[0]).toMatchObject({ label: 'Closed Title b', kind: 'tabs', at: NOW });
    const back = apply(r.state, { type: 'undo' }, ctx);
    checkInvariants(back.state);
    expect(back.state.groups.g1!.tabIds).toEqual(['a', 'b', 'c']);
    expect(back.effects).toEqual([{ type: 'create', tabId: 'b', url: 'https://b.test/', active: false }]);
  });

  it('several tabs closed at once share one undo entry', () => {
    const s = base();
    const r = run(s, snapOf(...without(s, 2, 3, 5)), { closedByUser: [5, 3, 2, 3, 888] });
    expect(Object.keys(r.state.tabs).sort()).toEqual(['a', 'e', 'f']);
    expect(r.state.undo.map((u) => u.label)).toEqual(['Closed 3 tabs']);
    const back = apply(r.state, { type: 'undo' }, ctx).state;
    expect(back.groups.g1!.tabIds).toEqual(['a', 'b', 'c']);
    expect(back.groups.g2!.tabIds).toEqual(['d']);
  });

  it('closedByUser keeps ghosts and inactive tabs', () => {
    const s = withInactive(withTabs(ghost('x', 'g1', 4)));
    const r = run(s, snapOf(), { closedByUser: [4, 5] });
    expect(r.state).toBe(s);
  });

  it('a tab reported closed stays closed although a late snapshot still lists it', () => {
    const s = base();
    const r = run(s, snapOf(...mirror(s).tabs, snapTab(40, 'https://gone.test/')), { closedByUser: [2, 40] });
    expect(r.state.tabs.b).toBeUndefined();
    expect(added(s, r.state)).toEqual([]);
  });

  it('a tab closed during startup is not revived by another tab with its address', () => {
    const s = base();
    const r = run(s, snapOf(...without(s, 2), snapTab(70, 'https://b.test/')), { closedByUser: [2], ...STARTUP });
    expect(r.state.tabs.b).toBeUndefined();
    expect(added(s, r.state)).toMatchObject([{ chromeTabId: 70, groupId: 'u1' }]);
  });
});

describe('absence', () => {
  it('empty snapshot turns every live tab into a ghost and removes none', () => {
    const s = base();
    for (const startup of [false, true]) {
      const r = run(s, snapOf(), { startup });
      expect(Object.keys(r.state.tabs)).toEqual(Object.keys(s.tabs));
      expect(r.state.groups).toEqual(s.groups);
      for (const t of Object.values(r.state.tabs)) {
        const { windowId: _w, ...rest } = s.tabs[t.id]!;
        expect(t).toEqual({ ...rest, status: 'ghost', active: false, lastActiveAt: t.id === 'a' ? NOW : 10 });
      }
      expect(r.state.undo).toEqual([]);
      expect(r.effects).toEqual([]);
    }
  });

  it('an absent tab loses its audible and dirty flags', () => {
    const s = withTabs(tab('a', 'g1', 1, { audible: true, dirty: true, pinned: true, neverSleep: true }));
    expect(run(s, snapOf()).state.tabs.a).toEqual(ghost('a', 'g1', 1, { pinned: true, neverSleep: true }));
  });

  it('a transient partial snapshot outside startup duplicates nothing', () => {
    const s = base();
    const gone = run(s, snapOf(...mirror(s).tabs.slice(0, 2))).state;
    expect(gone.tabs.d).toMatchObject({ status: 'ghost', chromeTabId: 5 });
    const back = run(gone, mirror(s));
    expect(back.state.groups).toEqual(s.groups);
    for (const id of ['b', 'c', 'd', 'e', 'f']) expect(back.state.tabs[id]).toEqual(s.tabs[id]);
    expect(Object.keys(back.state.tabs)).toEqual(Object.keys(s.tabs));
    expect(back.effects).toEqual([]);
  });

  it('outside startup a ghost needs the same chromeTabId and the same address', () => {
    const s = withTabs(ghost('x', 'g1', 4));
    const r = run(s, snapOf(snapTab(4, 'https://other.test/')));
    expect(r.state.tabs.x).toMatchObject({ status: 'ghost', url: 'https://x.test/' });
    expect(added(s, r.state)).toMatchObject([{ chromeTabId: 4, url: 'https://other.test/' }]);
    expect(r.state.tabs.x!.chromeTabId).toBeUndefined(); // the id has a new owner
  });

  it('outside startup a new tab with a ghost\'s URL does not take over the ghost', () => {
    const s = withTabs(ghost('x', 'g1', 4), ghost('y', 'g2'));
    const r = run(s, snapOf(snapTab(50, 'https://x.test/'), snapTab(51, 'https://y.test/')));
    expect(r.state.tabs.x).toEqual(s.tabs.x);
    expect(r.state.tabs.y).toEqual(s.tabs.y);
    expect(added(s, r.state).map((t) => [t.chromeTabId, t.groupId])).toEqual([[50, 'u1'], [51, 'u1']]);
  });

  it('a ghost that waited since the session began is taken over by a late tab with its URL, once', () => {
    const s = withTabs(ghost('x', 'g1', 4), ghost('y', 'g2'));
    const r = run(s, snapOf(snapTab(50, 'https://x.test/'), snapTab(52, 'https://x.test/')), { prior: ['x'] });
    expect(r.state.tabs.x).toMatchObject({ status: 'open', chromeTabId: 50, groupId: 'g1' });
    expect(r.state.tabs.y).toEqual(s.tabs.y); // not waiting since the start: untouched
    expect(added(s, r.state).map((t) => t.chromeTabId)).toEqual([52]); // the second tab gets a tile of its own
  });

  it('a tab that returns under a new id in the same snapshot takes its tile again', () => {
    const s = withTabs(tab('a', 'g1', 2), tab('b', 'g2', 3));
    const r = run(s, snapOf(snapTab(60, 'https://a.test/'), snapTab(61, 'https://b.test/')));
    expect(r.state.tabs.a).toMatchObject({ status: 'open', chromeTabId: 60, groupId: 'g1' });
    expect(r.state.tabs.b).toMatchObject({ status: 'open', chromeTabId: 61, groupId: 'g2' });
    expect(added(s, r.state)).toEqual([]);
  });

  it('an open tab that never got a chromeTabId becomes a ghost', () => {
    const s = withTabs(tab('a', 'g1', undefined, { active: true, dirty: true }), tab('b', 'g1', 2));
    const r = run(s, snapOf(same(s.tabs.b!)));
    expect(r.state.tabs.a).toEqual(ghost('a', 'g1', undefined, { lastActiveAt: NOW }));
    expect(r.state.tabs.b).toEqual(s.tabs.b);
    expect(r.effects).toEqual([]);
    // Outside startup a tab with its address does not bind it either.
    const other = run(s, snapOf(snapTab(60, 'https://a.test/'), same(s.tabs.b!)));
    expect(other.state.tabs.a!.status).toBe('ghost');
    expect(added(s, other.state)).toMatchObject([{ chromeTabId: 60 }]);
  });

  it('a tile whose Chrome tab shows a hidden page becomes a ghost and releases its chromeTabId', () => {
    const s = withTabs(tab('a', 'g1', 1, { active: true }), ghost('x', 'g1', 4), tab('b', 'g1', 2));
    const r = run(s, snapOf(same(s.tabs.b!)), { hidden: [1, 4, 800] });
    expect(r.state.tabs.a).toEqual(ghost('a', 'g1', undefined, { lastActiveAt: NOW }));
    expect(r.state.tabs.x).toEqual(ghost('x', 'g1'));
    // The released id can then carry another page without touching the tile.
    const next = run(r.state, snapOf(same(s.tabs.b!), snapTab(1, 'https://a.test/')));
    expect(next.state.tabs.a).toEqual(r.state.tabs.a);
    expect(added(r.state, next.state)).toMatchObject([{ chromeTabId: 1 }]);
  });

  it('inactive tabs never match', () => {
    const s = withInactive(empty());
    for (const startup of [true, false]) {
      const r = run(s, snapOf(snapTab(5, 'https://z.test/')), { startup, replaced: [[5, 6]], hidden: [6] });
      expect(r.state.tabs.z).toEqual(s.tabs.z);
      expect(added(s, r.state)).toMatchObject([{ chromeTabId: 5 }]);
    }
  });
});

describe('restart', () => {
  it('beginSession turns live tabs into ghosts that keep their chromeTabId', () => {
    const s = withInactive(withTabs(
      tab('a', 'g1', 1, { active: true, audible: true, dirty: true }), tab('c', 'g1', 3, { status: 'asleep' }), ghost('x', 'g1', 4),
    ));
    deepFreeze(s);
    const r = beginSession(s);
    check(r);
    expect(r).toEqual({ ...s, tabs: { a: ghost('a', 'g1', 1), c: ghost('c', 'g1', 3), x: s.tabs.x, z: s.tabs.z } });
    expect(beginSession(r)).toBe(r);
  });

  it('partial snapshot then full snapshot during startup reconnects all ghosts', () => {
    const s = base();
    const full = mirror(s).tabs.map((t, i) => ({ ...t, chromeTabId: 100 + i, title: '', active: i === 1 }));
    let cur = beginSession(s);
    for (const tabs of [[], full.slice(0, 2), full.slice(3, 5), full]) cur = run(cur, snapOf(...tabs), STARTUP).state;
    expect(Object.keys(cur.tabs)).toEqual(Object.keys(s.tabs));
    expect(cur.groups).toEqual(s.groups);
    expect(Object.values(cur.tabs).map((t) => [t.id, t.chromeTabId, t.status, t.title])).toEqual(
      Object.values(s.tabs).map((t, i) => [t.id, 100 + i, t.id === 'c' ? 'asleep' : 'open', t.title]),
    );
  });

  it('three tabs with one URL in two groups reconnect once each, no duplicates', () => {
    const url = 'https://same.test/';
    const s = withTabs(ghost('p', 'g1', 1, { url }), ghost('q', 'g1', 2, { url }), ghost('r', 'g2', 3, { url }));
    const groups: SnapGroup[] = [
      { chromeGroupId: 71, windowId: 1, title: 'Group g2', color: 'blue', collapsed: false },
      { chromeGroupId: 72, windowId: 1, title: 'Group g1', color: 'blue', collapsed: false },
    ];
    const ids = (r: Result) => ['p', 'q', 'r'].map((id) => r.state.tabs[id]!.chromeTabId);
    // Group titles decide, then order.
    const titled = run(s, { groups, tabs: [
      snapTab(101, url, { chromeGroupId: 71 }), snapTab(102, url, { chromeGroupId: 72 }), snapTab(103, url, { chromeGroupId: 72 }),
    ] }, STARTUP);
    expect(ids(titled)).toEqual([102, 103, 101]);
    // An ungrouped tab listed first does not take a place that a titled one wants.
    const mixed = run(s, { groups, tabs: [
      snapTab(101, url), snapTab(102, url, { chromeGroupId: 72 }), snapTab(103, url, { chromeGroupId: 72 }),
    ] }, STARTUP);
    expect(ids(mixed)).toEqual([102, 103, 101]);
    // Without titles: snapshot order against state order.
    const plain = run(s, snapOf(snapTab(101, url), snapTab(102, url), snapTab(103, url)), STARTUP);
    expect(ids(plain)).toEqual([101, 102, 103]);
    for (const r of [titled, mixed, plain]) expect(Object.keys(r.state.tabs)).toEqual(['p', 'q', 'r']);
    // A fourth tab has nothing left to reconnect to.
    const four = run(s, snapOf(...[101, 102, 103, 104].map((id) => snapTab(id, url))), STARTUP);
    expect(added(s, four.state)).toMatchObject([{ chromeTabId: 104, groupId: 'u1' }]);
  });

  it('state order is workspace order, then board order, then tab order', () => {
    const url = 'https://same.test/';
    const s = withTabs(
      ghost('p', 'u2', undefined, { url }), ghost('q', 'g2', undefined, { url }),
      ghost('r', 'g1', undefined, { url }), ghost('t', 'u1', undefined, { url }),
    );
    const r = run(s, snapOf(...[1, 2, 3, 4].map((id) => snapTab(id, url))), STARTUP);
    expect(['t', 'r', 'q', 'p'].map((id) => r.state.tabs[id]!.chromeTabId)).toEqual([1, 2, 3, 4]);
    const swapped = run({ ...s, workspaceOrder: ['w2', 'w1'] }, snapOf(snapTab(1, url)), STARTUP);
    expect(swapped.state.tabs.p!.chromeTabId).toBe(1);
  });

  it('chromeTabId and address together beat the order', () => {
    const url = 'https://same.test/';
    const s = withTabs(ghost('p', 'g1', 1, { url }), ghost('q', 'g1', 2, { url }));
    const r = run(s, snapOf(snapTab(2, url), snapTab(1, url)), STARTUP);
    expect([r.state.tabs.p!.chromeTabId, r.state.tabs.q!.chromeTabId]).toEqual([1, 2]);
  });

  it('a reused chromeTabId with a different URL is not matched at startup', () => {
    for (const s of [withTabs(ghost('x', 'g1', 4)), beginSession(withTabs(tab('x', 'g1', 4)))]) {
      const r = run(s, snapOf(snapTab(4, 'https://other.test/')), STARTUP);
      expect(r.state.tabs.x).toMatchObject({ status: 'ghost', url: 'https://x.test/', title: 'Title x' });
      expect(added(s, r.state)).toMatchObject([{ chromeTabId: 4, url: 'https://other.test/', groupId: 'u1' }]);
      expect(r.effects).toEqual([]);
    }
  });

  it('a tab that navigates while startup is still true keeps its one tile', () => {
    const s = beginSession(withTabs(tab('a', 'g1', 1), tab('b', 'g1', 2)));
    const first = run(s, snapOf(snapTab(50, 'https://a.test/')), STARTUP).state;
    // Its new address is the one ghost b waits with: the tile follows its tab, b is left alone.
    const r = run(first, snapOf(snapTab(50, 'https://b.test/')), STARTUP);
    expect(Object.keys(r.state.tabs)).toEqual(['a', 'b']);
    expect(r.state.tabs.a).toMatchObject({ status: 'open', chromeTabId: 50, url: 'https://b.test/', groupId: 'g1' });
    expect(r.state.tabs.b).toEqual(first.tabs.b);
    expect(r.effects).toEqual([]);
    const full = run(r.state, snapOf(snapTab(50, 'https://b.test/'), snapTab(51, 'https://b.test/')), STARTUP);
    expect(Object.keys(full.state.tabs)).toEqual(['a', 'b']);
    expect(full.state.tabs.b).toMatchObject({ status: 'open', chromeTabId: 51 });
  });

  it('a tab that went missing in this same startup snapshot is reconnected by address, after older ghosts', () => {
    const url = 'https://same.test/';
    const s = withTabs(tab('p', 'g1', 1, { url }), ghost('q', 'g1', undefined, { url }));
    const r = run(s, snapOf(snapTab(8, url), snapTab(9, url)), STARTUP);
    expect([r.state.tabs.q!.chromeTabId, r.state.tabs.p!.chromeTabId]).toEqual([8, 9]);
    expect(added(s, r.state)).toEqual([]);
    expect(r.effects).toEqual([{ type: 'discard', tabs: [r.state.tabs.q] }]); // p was never a ghost
  });

  it('startup emits discard for every restored non-active tab that is not discarded', () => {
    const s = withTabs(
      ghost('a', 'g1', 1), ghost('b', 'g1', 2), ghost('c', 'g1', 3), ghost('d', 'g2', 4), ghost('e', 'u1'),
      ghost('p', 'u1', undefined, { neverSleep: true }), tab('live', 'u1', 9), ghost('gone', 'u1', 10),
    );
    const snap = snapOf(
      snapTab(1, 'https://a.test/', { active: true }), snapTab(22, 'https://b.test/'), snapTab(3, 'https://c.test/', { discarded: true }),
      snapTab(4, 'https://d.test/', { audible: true }), snapTab(25, 'https://e.test/'), snapTab(26, 'https://p.test/', { pinned: true }),
      same(s.tabs.live!), snapTab(27, 'https://brand-new.test/'),
    );
    const r = run(s, snap, STARTUP);
    expect(r.effects).toEqual([{ type: 'discard', tabs: ['e', 'p', 'b'].map((id) => r.state.tabs[id]) }]);
    // Open until Chrome says discarded.
    expect(r.state.tabs.b).toMatchObject({ status: 'open', chromeTabId: 22, windowId: 1, lastActiveAt: 10 });
    expect(r.state.tabs.a).toMatchObject({ status: 'open', active: true, lastActiveAt: NOW });
    expect(r.state.tabs.c!.status).toBe('asleep');
    const again = run(r.state, snap, STARTUP);
    expect(again.state).toBe(r.state);
    expect(again.effects).toEqual([]);
  });

  it('sleepRestored overrides whether reconnected tabs are discarded', () => {
    const s = withTabs(ghost('a', 'g1', 1));
    const snap = snapOf(snapTab(1, 'https://a.test/'));
    expect(run(s, snap, { startup: true, sleepRestored: false }).effects).toEqual([]);
    expect(run(s, snap, { startup: false }).effects).toEqual([]);
    expect(run(s, snap, { startup: false, sleepRestored: true }).effects).toMatchObject([{ type: 'discard', tabs: [{ id: 'a' }] }]);
    expect(run(s, snap, { startup: false }).state.tabs.a!.status).toBe('open');
  });

  it('puts no restored tab to sleep when sleep is turned off', () => {
    const s = withTabs(ghost('a', 'g1', 1));
    s.settings.sleepEnabled = false;
    const snap = snapOf(snapTab(1, 'https://a.test/'));
    expect(run(s, snap, STARTUP).effects).toEqual([]);
    expect(run(s, snap, { startup: true, sleepRestored: true }).effects).toEqual([]);
  });
});

describe('isHiddenUrl', () => {
  const origin = 'chrome-extension://abc';
  it.each([
    `${origin}/index.html?mode=newtab`, `${origin}/`, origin, 'chrome://newtab', 'chrome://newtab/', 'chrome://new-tab-page',
    'chrome://new-tab-page/', '', 'about:blank',
  ])('hides %j', (url) => {
    expect(isHiddenUrl(url, origin)).toBe(true);
    expect(isHiddenUrl(url, `${origin}/`)).toBe(true);
  });
  it.each([
    'chrome-extension://abcdef/index.html', 'chrome://settings/', 'chrome://newtabs/', 'https://abc/', 'about:version',
    'https://x.test/?u=chrome://newtab/',
  ])('shows %j', (url) => expect(isHiddenUrl(url, origin)).toBe(false));
});

it('random open/close/move/restart sequences never lose or duplicate a tab', () => {
  let seed = 7;
  const rnd = (k: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % k;
  };
  const URLS = ['https://p.test/', 'https://q.test/', 'https://r.test/', 'https://s.test/'];
  const shuffle = <T>(list: T[]) => list.map((v) => ({ v, k: rnd(1000) })).sort((a, b) => a.k - b.k).map((e) => e.v);
  const subset = (tabs: SnapTab[]) => tabs.filter(() => rnd(2) === 0);
  let removedTotal = 0;
  let restarts = 0;

  for (let round = 0; round < 30; round++) {
    let s = base();
    let chrome = mirror(s).tabs;
    let nextId = 200;
    let now = 10_000;
    let groups: SnapGroup[] = [];

    /** Ingests and checks everything that must hold after any ingest. */
    const feed = (tabs: SnapTab[], over: Partial<IngestInfo> = {}) => {
      const before = s;
      const snap = { tabs: structuredClone(tabs), groups };
      const r = run(before, snap, over, { ...ctx, now: ++now });
      s = r.state;
      const closed = new Set(over.closedByUser ?? []);
      const lost = Object.keys(before.tabs).filter((id) => !s.tabs[id]).sort();
      const expected = Object.values(before.tabs).filter((t) => isLive(t) && closed.has(t.chromeTabId!));
      expect(lost).toEqual(expected.map((t) => t.id).sort());
      if (lost.length > 0) {
        removedTotal += lost.length;
        expect(s.undo[0]!.tabs.map((e) => e.tab.id).sort()).toEqual(lost);
      }
      const held = Object.values(s.tabs).map((t) => t.chromeTabId).filter((id) => id !== undefined);
      expect(new Set(held).size).toBe(held.length); // ghosts included
      const live = Object.values(s.tabs).filter(isLive);
      expect(live.map((t) => t.chromeTabId).sort()).toEqual(tabs.map((t) => t.chromeTabId).sort());
      for (const t of tabs) expect(live.find((l) => l.chromeTabId === t.chromeTabId)!.url).toBe(t.url);
      for (const e of r.effects) expect(e.type).toBe('discard');
      const again = run(s, snap, over, { ...ctx, now: ++now });
      expect(again.state).toBe(s);
      expect(again.effects).toEqual([]);
    };

    for (let step = 0; step < 25; step++) {
      const victim = chrome[rnd(chrome.length || 1)];
      const tiles = Object.keys(s.tabs).filter((id) => s.tabs[id]!.status !== 'inactive');
      const tile = tiles[rnd(tiles.length || 1)];
      switch (rnd(9)) {
        case 0: case 1:
          chrome.push(snapTab(nextId++, URLS[rnd(URLS.length)]!, victim ? { openerTabId: victim.chromeTabId } : {}));
          feed(chrome);
          break;
        case 2: // the user closes a tab
          if (!victim) break;
          chrome = chrome.filter((t) => t !== victim);
          feed(chrome, { closedByUser: [victim.chromeTabId] });
          break;
        case 3: // a tile is dragged in the app
          if (!tile) break;
          s = apply(s, { type: 'moveTabs', tabIds: [tile], groupId: ['u1', 'g1', 'g2', 'u2'][rnd(4)]!, index: rnd(5) }, ctx).state;
          feed(chrome);
          break;
        case 4: { // a tab moves to another window, navigates, sleeps or becomes active
          if (!victim) break;
          const changes: Partial<SnapTab>[] = [
            { windowId: 1 + rnd(3) }, { url: URLS[rnd(URLS.length)]! }, { discarded: !victim.discarded }, { active: !victim.active },
          ];
          Object.assign(victim, changes[rnd(4)]);
          feed(chrome);
          break;
        }
        case 5: { // Chrome swaps the id
          if (!victim) break;
          const old = victim.chromeTabId;
          victim.chromeTabId = nextId++;
          feed(chrome, { replaced: [[old, victim.chromeTabId]] });
          break;
        }
        case 6: { // transient partial snapshot
          const before = Object.keys(s.tabs);
          feed(subset(chrome));
          feed(chrome);
          expect(Object.keys(s.tabs)).toEqual(before);
          break;
        }
        case 7: { // the app stashes a tile, which closes the real tab, and restores it as a ghost
          if (!tile) break;
          const held = isLive(s.tabs[tile]!) ? s.tabs[tile]!.chromeTabId : undefined;
          s = apply(s, { type: 'stashTabs', tabIds: [tile] }, ctx).state;
          s = apply(s, { type: 'restoreInactive', tabIds: [tile], open: false }, ctx).state;
          chrome = chrome.filter((t) => t.chromeTabId !== held);
          feed(chrome);
          break;
        }
        default: { // restart: new ids that may collide with old ones, tabs trickle in, any order
          restarts++;
          const before = Object.keys(s.tabs);
          const ids = shuffle(Array.from({ length: chrome.length }, (_, i) => (rnd(2) ? i + 1 : nextId + i)));
          nextId += 100;
          groups = [{ chromeGroupId: 1, windowId: 1, title: 'Group g1', color: 'blue', collapsed: false }];
          chrome = shuffle(chrome).map((t, i) => {
            const { openerTabId: _o, ...rest } = t;
            return { ...rest, chromeTabId: ids[i]!, chromeGroupId: rnd(2) ? 1 : -1 };
          });
          s = beginSession(deepFreeze(s));
          check(s);
          for (const tabs of [[], subset(chrome), subset(chrome), chrome]) feed(tabs, STARTUP);
          expect(Object.keys(s.tabs)).toEqual(before); // all reconnected, none duplicated
        }
      }
    }
  }
  expect(removedTotal).toBeGreaterThan(20);
  expect(restarts).toBeGreaterThan(20);
}, 30_000);
