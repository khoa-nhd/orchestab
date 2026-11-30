import { describe, expect, it } from 'vitest';
import { apply } from '../../src/core/apply';
import { createInitialState, DEFAULT_VIEW } from '../../src/core/defaults';
import { emptyMemory, mergeGroups, recordCreated, type SyncMemory, type SyncOp } from '../../src/core/groupSync';
import { ingest, type SnapGroup, type Snapshot, type SnapTab } from '../../src/core/ingest';
import { parseBackup, serializeBackup } from '../../src/core/schema';
import type { AppState, Command, Ctx, Effect, Group, Tab } from '../../src/core/types';
import { applyOps, COLORS, FakeChrome } from './fakeChrome';
import { checkInvariants } from './invariants';

let n = 0;
const ctx: Ctx = { now: 5000, newId: () => `n${++n}` };
type Opts = { appWins?: boolean; workspaceChanged?: boolean };
interface World { state: AppState; snap: Snapshot; mem: SyncMemory }

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function group(id: string, workspaceId: string, over: Partial<Group> = {}): Group {
  return {
    id, workspaceId, kind: 'normal', title: `Group ${id}`, color: 'blue', tabIds: [], collapsed: false,
    view: { ...DEFAULT_VIEW }, neverSleep: false, ...over,
  };
}

/** A tile; 't7' lives in Chrome tab 7. */
function tab(id: string, groupId: string, over: Partial<Tab> = {}): Tab {
  return {
    id, groupId, url: `https://${id}.test/`, title: id, status: 'open', chromeTabId: Number(id.slice(1)), windowId: 1, active: false,
    pinned: false, audible: false, dirty: false, neverSleep: false, lastActiveAt: 10, ...over,
  };
}

function ghost(id: string, groupId: string): Tab {
  const { chromeTabId: _c, windowId: _w, ...rest } = tab(id, groupId);
  return { ...rest, status: 'ghost' };
}

/** w1 (active): u1, g1 "Work" blue, g2 "Play" red; w2: u2, g3 "Docs" green. */
function stateWith(...tabs: Tab[]): AppState {
  let k = 0;
  const s = createInitialState({ now: 0, newId: () => ['w1', 'u1'][k++]! });
  s.groups.g1 = group('g1', 'w1', { title: 'Work' });
  s.groups.g2 = group('g2', 'w1', { title: 'Play', color: 'red' });
  s.workspaces.w1!.boards.tabs = [[{ kind: 'group', id: 'u1' }, { kind: 'group', id: 'g1' }], [{ kind: 'group', id: 'g2' }], [], []];
  s.workspaces.w2 = {
    id: 'w2', name: 'Second', ungroupedId: 'u2', inactiveTabIds: [],
    boards: { tabs: [[{ kind: 'group', id: 'u2' }], [{ kind: 'group', id: 'g3' }], [], []], frequent: [[], [], [], []] },
  };
  s.groups.u2 = group('u2', 'w2', { kind: 'ungrouped', title: 'Ungrouped', color: 'grey' });
  s.groups.g3 = group('g3', 'w2', { title: 'Docs', color: 'green' });
  s.workspaceOrder = ['w1', 'w2'];
  for (const t of tabs) {
    s.tabs[t.id] = t;
    s.groups[t.groupId]!.tabIds.push(t.id);
  }
  checkInvariants(s);
  return s;
}

type Row = [id: number, windowId: number, group?: number, over?: Partial<SnapTab>];
type GroupRow = [id: number, windowId: number, title: string, color: SnapGroup['color'], collapsed?: boolean];
function snapOf(rows: Row[], groups: GroupRow[] = []): Snapshot {
  const next = new Map<number, number>();
  return {
    tabs: rows.map(([chromeTabId, windowId, g, over]) => {
      const index = next.get(windowId) ?? 0;
      next.set(windowId, index + 1);
      return {
        chromeTabId, windowId, index, url: `https://t${chromeTabId}.test/`, title: `t${chromeTabId}`, active: false, pinned: false,
        audible: false, discarded: false, chromeGroupId: g ?? -1, ...over,
      };
    }),
    groups: groups.map(([chromeGroupId, windowId, title, color, collapsed]) => ({ chromeGroupId, windowId, title, color, collapsed: collapsed ?? false })),
  };
}

function merge(w: World, opts?: Opts) {
  const before = deepFreeze(structuredClone({ state: w.state, snap: w.snap, mem: w.mem }));
  const r = mergeGroups(before.state, before.snap, before.mem, ctx, opts);
  checkInvariants(r.state);
  const backup = parseBackup(serializeBackup(r.state));
  expect(backup.ok, backup.ok ? '' : backup.error).toBe(true);
  if (r.state !== before.state) expect(r.state, 'no change must return the same state').not.toEqual(before.state);
  return { ...r, unchanged: r.state === before.state };
}

/** Merge, run the ops in the fake Chrome and record created groups. */
function cycle(w: World, opts?: Opts): World & { ops: SyncOp[]; unchanged: boolean } {
  const r = merge(w, opts);
  const { snap, created } = applyOps(w.snap, r.ops, r.state);
  let { mem } = r;
  for (const c of created) {
    const { title, color } = r.state.groups[c.groupId]!;
    mem = recordCreated(deepFreeze(mem), c.groupId, c.windowId, c.chromeGroupId, c.chromeTabIds, title, color);
  }
  return { state: structuredClone(r.state), snap, mem, ops: r.ops, unchanged: r.unchanged };
}

/** One cycle, one more when a group was created, and then nothing may be left to do. */
function settle(w: World, opts?: Opts): World {
  const made = (ops: SyncOp[]) => ops.some((o) => o.type === 'group' && o.chromeGroupId === undefined);
  let r = cycle(w, opts);
  if (made(r.ops)) {
    const settled = r.state;
    r = cycle(r);
    expect(r.ops.filter((o) => o.type !== 'order')).toEqual([]);
    expect(r.state).toEqual(settled);
  }
  const again = merge(r);
  expect(again.ops).toEqual([]);
  expect(again.unchanged).toBe(true);
  return { state: r.state, snap: r.snap, mem: r.mem };
}

const synced = (state: AppState, snap: Snapshot): World => settle({ state, snap, mem: emptyMemory });
function inChrome(w: World, edit: (c: FakeChrome) => void): World {
  const c = new FakeChrome(w.snap);
  edit(c);
  return { ...w, snap: c.snapshot() };
}
function inApp(w: World, ...commands: Command[]): World {
  return { ...w, state: commands.reduce((s, c) => apply(s, c, ctx).state, w.state) };
}
/** A new Chrome tab that already has its tile, as after ingest. */
function withNew(w: World, t: Tab, over: Partial<SnapTab> = {}): World {
  const state = structuredClone(w.state);
  state.tabs[t.id] = t;
  state.groups[t.groupId]!.tabIds.push(t.id);
  return inChrome({ ...w, state }, (c) => c.create(t.windowId!, { chromeTabId: t.chromeTabId!, ...over }));
}
const tiles = (w: { state: AppState }, g: string) => w.state.groups[g]!.tabIds;
const newGroups = (w: { state: AppState }) => Object.values(w.state.groups).filter((g) => !['u1', 'u2', 'g1', 'g2', 'g3'].includes(g.id));
const members = (w: World, chromeGroupId: number) => new FakeChrome(w.snap).members(chromeGroupId);

/** g1 = t1 t2 t3 in Chrome group 11, g2 = t4 in group 12, t5 ungrouped; all in window 1. */
function base(): World {
  return synced(
    stateWith(tab('t1', 'g1'), tab('t2', 'g1'), tab('t3', 'g1'), tab('t4', 'g2'), tab('t5', 'u1')),
    snapOf([[1, 1, 11], [2, 1, 11], [3, 1, 11], [4, 1, 12], [5, 1]], [[11, 1, 'Work', 'blue'], [12, 1, 'Play', 'red']]),
  );
}

/** g1 in windows 1 (t1 t2, group 11) and 2 (t3 t4, group 21). */
function twoWindows(): World {
  return synced(
    stateWith(tab('t1', 'g1'), tab('t2', 'g1'), tab('t3', 'g1', { windowId: 2 }), tab('t4', 'g1', { windowId: 2 })),
    snapOf([[1, 1, 11], [2, 1, 11], [3, 2, 21], [4, 2, 21]], [[11, 1, 'Work', 'blue'], [21, 2, 'Work', 'blue']]),
  );
}

describe('binding and adoption', () => {
  it('adopts a new Chrome group into the active workspace with name and color', () => {
    const w = cycle({
      state: stateWith(tab('t1', 'u1'), tab('t2', 'g1'), tab('t3', 'u2')), mem: emptyMemory,
      snap: snapOf([[2, 1, 11], [1, 1, 11], [3, 1]], [[11, 1, 'News', 'pink']]),
    });
    const [g, ...none] = newGroups(w);
    expect(none).toEqual([]);
    expect(g).toEqual({
      id: g!.id, workspaceId: 'w1', kind: 'normal', title: 'News', color: 'pink', tabIds: ['t2', 't1'], collapsed: false,
      view: DEFAULT_VIEW, neverSleep: false,
    });
    expect(w.state.workspaces.w1!.boards.tabs.flat()).toContainEqual({ kind: 'group', id: g!.id });
    expect(w.ops).toEqual([]);
    expect(w.mem).toEqual({
      bindings: { 11: { groupId: g!.id, windowId: 1, title: 'News', color: 'pink' } },
      membership: { 1: 11, 2: 11, 3: -1 }, order: { 11: [2, 1] }, windows: { 1: 1, 2: 1, 3: 1 },
    });
  });

  it('a new Chrome group made from tabs of a bound group is adopted on its own', () => {
    const w = settle(inChrome(base(), (c) => c.group([2, 3])));
    expect(newGroups(w)).toMatchObject([{ title: '', color: 'grey', tabIds: ['t2', 't3'] }]);
    expect(tiles(w, 'g1')).toEqual(['t1']);
  });

  it('binds an unbound Chrome group to the app group with same title and color that has no binding in that window', () => {
    const w = cycle({
      state: stateWith(tab('t1', 'g1'), tab('t2', 'u1', { windowId: 2 })), mem: emptyMemory,
      snap: snapOf([[1, 1, 11], [2, 2, 21]], [[11, 1, 'Work', 'blue'], [21, 2, 'Work', 'blue']]),
    });
    expect(newGroups(w)).toEqual([]);
    expect(tiles(w, 'g1')).toEqual(['t1', 't2']);
    expect(w.mem.bindings[21]).toEqual({ groupId: 'g1', windowId: 2, title: 'Work', color: 'blue' });
    expect(w.ops).toEqual([]);
    const taken = cycle(inChrome(base(), (c) => Object.assign(c.groupInfo(c.group([5])), { title: 'Work', color: 'blue' })));
    expect(newGroups(taken), 'g1 already has a group in window 1').toMatchObject([{ title: 'Work', tabIds: ['t5'] }]);
    for (const [title, color] of [['Work', 'red'], ['work', 'blue']] as const) {
      const other = cycle({ state: stateWith(tab('t1', 'u1')), mem: emptyMemory, snap: snapOf([[1, 1, 11]], [[11, 1, title, color]]) });
      expect(newGroups(other)).toMatchObject([{ title, color }]);
    }
  });

  it('prefers the group that contains most of the tabs, then the active workspace', () => {
    const twins = (...tabs: Tab[]) => {
      const s = stateWith(...tabs);
      for (const id of ['g2', 'g3']) Object.assign(s.groups[id]!, { title: 'Work', color: 'blue' });
      s.activeWorkspaceId = 'w2';
      return { state: s, mem: emptyMemory, snap: snapOf([[1, 1, 11], [2, 1, 11], [3, 1, 11]], [[11, 1, 'Work', 'blue']]) };
    };
    const most = cycle(twins(tab('t1', 'g1'), tab('t2', 'g2'), tab('t3', 'g2')));
    expect(tiles(most, 'g2')).toEqual(['t1', 't2', 't3']);
    const active = cycle(twins(tab('t1', 'u1'), tab('t2', 'u1'), tab('t3', 'u1')));
    expect(tiles(active, 'g3')).toEqual(['t1', 't2', 't3']);
  });

  it('a title match never takes the app group whose tabs sit in another Chrome group', () => {
    for (const [holder, other] of [[11, 12], [12, 11]] as const) {
      const w = cycle({
        state: stateWith(tab('t1', 'g1'), tab('t2', 'u1')), mem: emptyMemory,
        snap: snapOf([[1, 1, holder], [2, 1, other]], [[11, 1, 'Work', 'blue'], [12, 1, 'Work', 'blue']]),
      });
      expect(tiles(w, 'g1')).toEqual(['t1']);
      expect(w.mem.bindings[holder]!.groupId).toBe('g1');
      expect(newGroups(w)).toMatchObject([{ id: w.mem.bindings[other]!.groupId, title: 'Work', tabIds: ['t2'] }]);
      expect(w.ops).toEqual([]);
    }
  });

  it('an empty title binds only through the tabs it contains', () => {
    const untitled = (t: Tab) => {
      const s = stateWith(t);
      s.groups.g1!.title = '';
      return cycle({ state: s, mem: emptyMemory, snap: snapOf([[1, 1, 11]], [[11, 1, '', 'blue']]) });
    };
    expect(newGroups(untitled(tab('t1', 'g1')))).toEqual([]);
    const other = untitled(tab('t1', 'u1'));
    expect(newGroups(other)).toMatchObject([{ title: '', tabIds: ['t1'] }]);
    expect(tiles(other, 'g1')).toEqual([]);
  });

  it('two windows, one app group -> two bindings, no op moves a tab between windows', () => {
    const r = cycle({ state: stateWith(tab('t1', 'g1'), tab('t2', 'g1', { windowId: 2 })), mem: emptyMemory, snap: snapOf([[1, 1], [2, 2]]) });
    expect(r.ops).toEqual([
      { type: 'group', chromeTabIds: [1], windowId: 1, groupId: 'g1' }, { type: 'group', chromeTabIds: [2], windowId: 2, groupId: 'g1' },
    ]);
    expect(Object.values(r.mem.bindings).map((b) => [b.groupId, b.windowId])).toEqual([['g1', 1], ['g1', 2]]);
    expect(r.snap.tabs.map((t) => [t.chromeTabId, t.windowId])).toEqual([[1, 1], [2, 2]]);
    expect(merge(r)).toMatchObject({ ops: [], unchanged: true });
  });

  it('a Chrome group that only holds tabs without a tile is not adopted', () => {
    const w = cycle({ state: stateWith(), mem: emptyMemory, snap: snapOf([[1, 1, 11]], [[11, 1, 'New', 'pink']]) });
    expect(w).toMatchObject({ ops: [], unchanged: true });
    expect(w.mem).toEqual(emptyMemory);
  });

  it('restart: without memory groups bind again and a tile elsewhere follows Chrome', () => {
    const w = cycle({
      ...inApp(base(), { type: 'moveTabs', tabIds: ['t4'], groupId: 'g3', index: 0 }), mem: emptyMemory,
      snap: snapOf([[1, 1, 51], [2, 1, 51], [3, 1, 51], [4, 1, 52], [5, 1]], [[51, 1, 'Work', 'blue'], [52, 1, 'Play', 'red']]),
    });
    expect(w.ops).toEqual([]);
    expect([tiles(w, 'g1'), tiles(w, 'g2'), tiles(w, 'g3')]).toEqual([['t1', 't2', 't3'], ['t4'], []]);
  });
});

describe('title and color', () => {
  it('renaming in Chrome renames the app group and the other window\'s copy', () => {
    const w = cycle(inChrome(twoWindows(), (c) => Object.assign(c.groupInfo(21), { title: 'Job', color: 'cyan' })));
    expect(w.state.groups.g1).toMatchObject({ title: 'Job', color: 'cyan' });
    expect(w.ops).toEqual([{ type: 'update', chromeGroupId: 11, title: 'Job', color: 'cyan' }]);
    expect(w.mem.bindings).toMatchObject({ 11: { title: 'Job', color: 'cyan' }, 21: { title: 'Job', color: 'cyan' } });
  });

  it('renaming in the app emits update for every binding', () => {
    const w = cycle(inApp(twoWindows(), { type: 'updateGroup', id: 'g1', patch: { title: 'Job' } }));
    expect(w.ops).toEqual([{ type: 'update', chromeGroupId: 11, title: 'Job' }, { type: 'update', chromeGroupId: 21, title: 'Job' }]);
    expect(merge(w)).toMatchObject({ ops: [], unchanged: true });
  });

  it('two copies renamed at once: the lowest chromeGroupId wins', () => {
    const w = cycle(inChrome(twoWindows(), (c) => { c.groupInfo(21).title = 'B'; c.groupInfo(11).title = 'A'; }));
    expect(w.state.groups.g1!.title).toBe('A');
    expect(w.ops).toEqual([{ type: 'update', chromeGroupId: 21, title: 'A' }]);
  });
});

describe('membership', () => {
  it('moving a tab in Chrome moves the tile; moving the tile emits group/ungroup', () => {
    const c = cycle(inChrome(base(), (f) => { f.group([5], 12); f.group([2], 12); }));
    expect(c.ops).toEqual([]);
    expect([tiles(c, 'g1'), tiles(c, 'g2'), tiles(c, 'u1')]).toEqual([['t1', 't3'], ['t2', 't4', 't5'], []]);
    const a = cycle(inApp(base(), { type: 'moveTabs', tabIds: ['t5'], groupId: 'g1', index: 1 }, { type: 'moveTabs', tabIds: ['t1'], groupId: 'u1', index: 0 }));
    expect(a.ops).toEqual([
      { type: 'group', chromeTabIds: [5], windowId: 1, groupId: 'g1', chromeGroupId: 11 },
      { type: 'ungroup', chromeTabIds: [1] },
      { type: 'order', chromeGroupId: 11, chromeTabIds: [5, 2, 3] },
    ]);
    expect(members(a, 11)).toEqual([5, 2, 3]);
    expect(merge(a)).toMatchObject({ ops: [], unchanged: true });
  });

  it('both changed: Chrome wins', () => {
    const inBoth = inApp(
      inChrome(base(), (f) => { f.group([2], 12); f.groupInfo(11).title = 'C'; f.order(11, [3, 1]); f.ungroup([4]); }),
      { type: 'moveTabs', tabIds: ['t2'], groupId: 'g3', index: 0 }, { type: 'moveTabs', tabIds: ['t4'], groupId: 'g1', index: 0 },
      { type: 'moveTabs', tabIds: ['t1'], groupId: 'g1', index: 0 }, { type: 'updateGroup', id: 'g1', patch: { title: 'A', color: 'pink' } },
    );
    const c = cycle(inBoth);
    expect(tiles(c, 'g2')).toEqual(['t2']);
    expect(tiles(c, 'u1')).toEqual(['t5', 't4']);
    expect(tiles(c, 'g1')).toEqual(['t3', 't1']);
    expect(c.state.groups.g1!.title).toBe('C');
    expect(c.ops, 'each field on its own').toEqual([{ type: 'update', chromeGroupId: 11, color: 'pink' }]);
  });

  it('moving to Ungrouped emits ungroup', () => {
    for (const groupId of ['u1', 'u2']) {
      const w = cycle(inApp(base(), { type: 'moveTabs', tabIds: ['t2', 't3'], groupId, index: 0 }));
      expect(w.ops).toEqual([{ type: 'ungroup', chromeTabIds: [2, 3] }]);
      expect(tiles(w, groupId).slice(0, 2)).toEqual(['t2', 't3']);
      expect(merge(w)).toMatchObject({ ops: [], unchanged: true });
    }
  });

  it('ungrouping in Chrome moves the tile to Ungrouped of the workspace of the group', () => {
    const w = synced(stateWith(tab('t1', 'g3'), tab('t2', 'g3')), snapOf([[1, 1, 11], [2, 1, 11]], [[11, 1, 'Docs', 'green']]));
    expect(w.state.activeWorkspaceId).toBe('w1');
    const r = cycle(inChrome(w, (c) => c.ungroup([2])));
    expect([r.ops, tiles(r, 'u2'), tiles(r, 'u1')]).toEqual([[], ['t2'], []]);
  });

  it('never emits group for pinned tabs', () => {
    const w = cycle({
      state: stateWith(tab('t1', 'g1', { pinned: true }), tab('t2', 'g1')), mem: emptyMemory,
      snap: snapOf([[1, 1, -1, { pinned: true }], [2, 1]]),
    });
    expect(w.ops).toEqual([{ type: 'group', chromeTabIds: [2], windowId: 1, groupId: 'g1' }]);
    expect(w.mem.membership[1]).toBe(-1);
  });

  it('a tab that becomes pinned keeps its app group and is grouped again when unpinned', () => {
    const w = cycle(inChrome(base(), (c) => c.setPinned(2, true)));
    expect([w.ops, tiles(w, 'g1'), w.mem.membership[2]]).toEqual([[], ['t1', 't2', 't3'], -1]);
    const back = cycle(inChrome(w, (c) => c.setPinned(2, false)));
    expect(back.ops[0]).toEqual({ type: 'group', chromeTabIds: [2], windowId: 1, groupId: 'g1', chromeGroupId: 11 });
    expect(tiles(back, 'g1')).toEqual(['t1', 't2', 't3']);
    expect(members(back, 11)).toEqual([1, 2, 3]);
  });

  it('ghosts and inactive tabs produce no ops', () => {
    const s = stateWith(ghost('t1', 'g1'), { ...tab('t2', 'g1'), status: 'ghost' }, tab('t3', 'g1'), tab('t9', 'g2'));
    s.tabs.t4 = { ...ghost('t4', 'u1'), status: 'inactive', chromeTabId: 4, origin: { groupId: 'g1', title: 'Work', color: 'blue', kind: 'normal', index: 0 } };
    s.workspaces.w1!.inactiveTabIds = ['t4'];
    const w = cycle({ state: s, mem: emptyMemory, snap: snapOf([[2, 1], [3, 1], [4, 1]]) });
    expect(w.ops, 't9 is live but absent').toEqual([{ type: 'group', chromeTabIds: [3], windowId: 1, groupId: 'g1' }]);
    expect(w.unchanged).toBe(true);
    expect(Object.keys(w.mem.membership)).toEqual(['3']);
  });

  it('no membership memory: a grouped tab follows Chrome, an ungrouped one follows the app', () => {
    const w = withNew(withNew(base(), tab('t6', 'g2')), tab('t7', 'g2'));
    const r = cycle(inChrome(w, (c) => c.group([6], 11)));
    expect(tiles(r, 'g1')).toEqual(['t1', 't2', 't3', 't6']);
    expect(tiles(r, 'g2')).toEqual(['t4', 't7']);
    expect(r.ops).toEqual([
      { type: 'group', chromeTabIds: [7], windowId: 1, groupId: 'g2', chromeGroupId: 12 }, { type: 'order', chromeGroupId: 12, chromeTabIds: [4, 7] },
    ]);
  });

  it('a link opened in a Chrome group takes the place Chrome gave it', () => {
    const r = cycle(withNew(base(), tab('t6', 'g1'), { openerTabId: 1 }));
    expect(r.ops).toEqual([]);
    expect(tiles(r, 'g1')).toEqual(['t1', 't6', 't2', 't3']);
  });

  it('a tab dragged to another window is grouped there by the app, not ungrouped', () => {
    const w = cycle(inChrome(twoWindows(), (c) => c.moveToWindow(2, 2)));
    expect(tiles(w, 'g1')).toEqual(['t1', 't2', 't3', 't4']);
    expect(w.ops).toEqual([
      { type: 'group', chromeTabIds: [2], windowId: 2, groupId: 'g1', chromeGroupId: 21 },
      { type: 'order', chromeGroupId: 21, chromeTabIds: [2, 3, 4] },
    ]);
    const alone = cycle(inChrome(base(), (c) => c.moveToWindow(2, 9)));
    expect(alone.ops).toEqual([{ type: 'group', chromeTabIds: [2], windowId: 9, groupId: 'g1' }]);
    expect(merge(alone)).toMatchObject({ ops: [], unchanged: true });
  });

  it('a group op that failed after a drag to another window is retried, not taken for an ungroup', () => {
    const dragged = inChrome(base(), (c) => c.moveToWindow(2, 9));
    const r = merge({ ...dragged, mem: merge(dragged).mem });
    expect(r.unchanged).toBe(true);
    expect(r.ops).toEqual([{ type: 'group', chromeTabIds: [2], windowId: 9, groupId: 'g1' }]);
  });

  it('a tab moved between two Chrome groups of the same app group changes nothing in the app', () => {
    const w = cycle(inChrome(twoWindows(), (c) => { c.moveToWindow(2, 2); c.group([2], 21); }));
    expect(w.unchanged).toBe(true);
    expect(w.mem.membership[2]).toBe(21);
    expect(w.ops.filter((o) => o.type !== 'order')).toEqual([]);
    expect(merge(w)).toMatchObject({ ops: [], unchanged: true });
  });

  it('a Chrome group dragged to another window stays bound, and new members go to the bigger copy', () => {
    const w = cycle(inChrome(twoWindows(), (c) => c.moveGroupToWindow(11, 2)));
    expect(w).toMatchObject({ ops: [], unchanged: true });
    expect(w.mem.bindings[11]!.windowId).toBe(2);
    for (const [from, to, target] of [[4, 11, 11], [2, 21, 21]] as const) {
      const r = cycle(withNew(inChrome(w, (c) => c.group([from], to)), tab('t5', 'g1', { windowId: 2 })));
      expect(r.ops.filter((o) => o.type === 'group')).toEqual([{ type: 'group', chromeTabIds: [5], windowId: 2, groupId: 'g1', chromeGroupId: target }]);
    }
  });

  it('single tabs of two groups swapped in the app do not address a group that just vanished', () => {
    const w = synced(stateWith(tab('t1', 'g1'), tab('t2', 'g2')), snapOf([[1, 1, 11], [2, 1, 12]], [[11, 1, 'Work', 'blue'], [12, 1, 'Play', 'red']]));
    const r = settle(inApp(w, { type: 'moveTabs', tabIds: ['t1'], groupId: 'g2', index: 0 }, { type: 'moveTabs', tabIds: ['t2'], groupId: 'g1', index: 0 }));
    const title = (id: number) => r.snap.groups.find((g) => g.chromeGroupId === r.snap.tabs.find((t) => t.chromeTabId === id)!.chromeGroupId)!.title;
    expect([title(1), title(2)]).toEqual(['Play', 'Work']);
  });

  it('tabs join a group before its last tab leaves', () => {
    const w = inApp(base(), { type: 'moveTabs', tabIds: ['t4'], groupId: 'g1', index: 3 }, { type: 'moveTabs', tabIds: ['t5'], groupId: 'g2', index: 0 });
    const r = cycle(w);
    expect(r.ops).toEqual([
      { type: 'group', chromeTabIds: [5], windowId: 1, groupId: 'g2', chromeGroupId: 12 },
      { type: 'group', chromeTabIds: [4], windowId: 1, groupId: 'g1', chromeGroupId: 11 },
      { type: 'order', chromeGroupId: 11, chromeTabIds: [1, 2, 3, 4] },
    ]);
    expect(merge(r)).toMatchObject({ ops: [], unchanged: true });
  });

  it('a create op that failed is retried, not taken for a move in Chrome', () => {
    const w = inApp(base(), { type: 'moveTabs', tabIds: ['t2'], groupId: 'g3', index: 0 });
    const r = merge({ ...w, mem: merge(w).mem });
    expect(r.unchanged).toBe(true);
    expect(r.ops).toEqual([{ type: 'group', chromeTabIds: [2], windowId: 1, groupId: 'g3' }]);
  });

  it('a tile the app already put into another Ungrouped stays there when Chrome ungroups the tab', () => {
    const w = cycle(inChrome(inApp(base(), { type: 'moveTabs', tabIds: ['t2'], groupId: 'u2', index: 0 }), (c) => c.ungroup([2])));
    expect(w).toMatchObject({ ops: [], unchanged: true });
  });

  it('a Chrome group kept alive by a tab that is not in the snapshot still gets its new title', () => {
    const w = inApp(base(), { type: 'updateGroup', id: 'g2', patch: { title: 'X' } }, { type: 'moveTabs', tabIds: ['t4'], groupId: 'u1', index: 0 });
    const r = cycle(w);
    const snap = { ...r.snap, groups: w.snap.groups };
    expect(merge({ ...r, snap })).toMatchObject({ ops: [{ type: 'update', chromeGroupId: 12, title: 'X' }], unchanged: true });
  });

  it('moving every tab out of a renamed group does not update the vanished Chrome group', () => {
    const w = cycle(inApp(base(), { type: 'updateGroup', id: 'g2', patch: { title: 'X' } }, { type: 'moveTabs', tabIds: ['t4'], groupId: 'u1', index: 0 }));
    expect(w.ops).toEqual([{ type: 'ungroup', chromeTabIds: [4] }]);
  });

  it('a dissolved group is ungrouped in Chrome and never adopted again', () => {
    const w = inApp(base(), { type: 'deleteGroup', id: 'g1', mode: 'dissolve' }, { type: 'moveTabs', tabIds: ['t2'], groupId: 'g2', index: 0 });
    const r = cycle(inChrome(w, (c) => c.group([5], 11)));
    expect(r.unchanged).toBe(true);
    expect(r.ops).toEqual([
      { type: 'group', chromeTabIds: [2], windowId: 1, groupId: 'g2', chromeGroupId: 12 },
      { type: 'ungroup', chromeTabIds: [1, 3, 5] },
      { type: 'order', chromeGroupId: 12, chromeTabIds: [2, 4] },
    ]);
    expect(merge(r)).toMatchObject({ ops: [], unchanged: true });
    const stuck = merge({ ...r, snap: w.snap }); // as if the ops had failed
    expect(newGroups(stuck)).toEqual([]);
    expect(stuck.unchanged).toBe(true);
    expect(stuck.ops[1]).toEqual({ type: 'ungroup', chromeTabIds: [1, 3] });
  });

  it('an emptied app group stays when Chrome drops its group', () => {
    const w = cycle(inChrome(base(), (c) => c.ungroup([1, 2, 3])));
    expect(w.ops).toEqual([]);
    expect(tiles(w, 'g1')).toEqual([]);
    expect(w.state.workspaces.w1!.boards.tabs.flat()).toContainEqual({ kind: 'group', id: 'g1' });
    expect(tiles(w, 'u1')).toEqual(['t5', 't1', 't2', 't3']);
    expect(w.mem.bindings[11]).toBeUndefined();
    expect(w.mem.order[11]).toBeUndefined();
  });
});

describe('order', () => {
  it('in-group order: Chrome change adopted, app change emits order; ghosts keep their slot', () => {
    const w = synced(
      stateWith(ghost('a', 'g1'), tab('t1', 'g1'), ghost('b', 'g1'), tab('t2', 'g1'), tab('t3', 'g1'), ghost('d', 'g1')),
      snapOf([[1, 1, 11], [2, 1, 11], [3, 1, 11]], [[11, 1, 'Work', 'blue']]),
    );
    const c = cycle(inChrome(w, (f) => f.order(11, [3, 1, 2])));
    expect([c.ops, tiles(c, 'g1')]).toEqual([[], ['a', 't3', 'd', 't1', 'b', 't2']]);
    const a = cycle(inApp(w, { type: 'moveTabs', tabIds: ['t3'], groupId: 'g1', index: 0 }));
    expect(a.ops).toEqual([{ type: 'order', chromeGroupId: 11, chromeTabIds: [3, 1, 2] }]);
    expect(tiles(a, 'g1')).toEqual(['t3', 'a', 't1', 'b', 't2', 'd']);
    expect(members(a, 11)).toEqual([3, 1, 2]);
  });

  it('a tab that joins in Chrome does not undo an app reorder of the others', () => {
    const w = inApp(base(), { type: 'moveTabs', tabIds: ['t3'], groupId: 'g1', index: 0 });
    const r = cycle(inChrome(w, (c) => c.group([5], 11)));
    expect(tiles(r, 'g1')).toEqual(['t3', 't5', 't1', 't2']); // t5 follows t3, as in Chrome
    expect(r.ops).toEqual([{ type: 'order', chromeGroupId: 11, chromeTabIds: [3, 5, 1, 2] }]);
  });

  it('a Chrome order change in one window leaves the tiles of the other window alone', () => {
    const w = synced(
      stateWith(tab('t1', 'g1'), tab('t3', 'g1', { windowId: 2 }), tab('t4', 'g1', { windowId: 2 }), tab('t2', 'g1')),
      snapOf([[1, 1, 11], [2, 1, 11], [3, 2, 21], [4, 2, 21]], [[11, 1, 'Work', 'blue'], [21, 2, 'Work', 'blue']]),
    );
    const r = cycle(inChrome(w, (c) => c.order(11, [2, 1])));
    expect([r.ops, tiles(r, 'g1')]).toEqual([[], ['t2', 't3', 't4', 't1']]);
  });

  it('a created group gets the app order even when Chrome keeps the strip order', () => {
    const w = cycle({ state: stateWith(tab('t2', 'g1'), tab('t1', 'g1')), mem: emptyMemory, snap: snapOf([[1, 1], [2, 1]]) });
    expect(w.ops).toEqual([{ type: 'group', chromeTabIds: [2, 1], windowId: 1, groupId: 'g1' }]);
    const r = cycle(w);
    expect(r.ops).toEqual([{ type: 'order', chromeGroupId: w.snap.groups[0]!.chromeGroupId, chromeTabIds: [2, 1] }]);
    expect(r.unchanged).toBe(true);
  });

  it('order in Ungrouped is never synced', () => {
    const w = synced(stateWith(tab('t1', 'u1'), tab('t2', 'u1')), snapOf([[1, 1], [2, 1]]));
    expect(cycle(inChrome(w, (c) => c.drag(2, 0)))).toMatchObject({ ops: [], unchanged: true });
    expect(cycle(inApp(w, { type: 'moveTabs', tabIds: ['t2'], groupId: 'u1', index: 0 })).ops).toEqual([]);
  });
});

describe('options', () => {
  it('workspaceChanged collapses other workspaces\' groups and expands the current ones, skipping a group holding a window\'s active tab', () => {
    const s = stateWith(tab('t1', 'g1'), tab('t2', 'g2'), tab('t3', 'g3'), tab('t4', 'g3', { windowId: 2 }), tab('t5', 'g3', { windowId: 3 }));
    const w = {
      state: s, mem: emptyMemory,
      snap: snapOf([[1, 1, 11], [2, 1, 12], [3, 1, 13], [4, 2, 23, { active: true }], [5, 3, 33]], [
        [11, 1, 'Work', 'blue', true], [12, 1, 'Play', 'red'], [13, 1, 'Docs', 'green'], [23, 2, 'Docs', 'green'], [33, 3, 'Docs', 'green', true],
      ]),
    };
    expect(cycle(w).ops).toEqual([]);
    const r = cycle(w, { workspaceChanged: true });
    expect(r.ops).toEqual([{ type: 'update', chromeGroupId: 11, collapsed: false }, { type: 'update', chromeGroupId: 13, collapsed: true }]);
    expect(merge(r, { workspaceChanged: true }).ops).toEqual([]);
  });

  it('collapse looks at where the active tab will be after the ops', () => {
    const w = synced(stateWith(tab('t1', 'g3'), tab('t2', 'u1')), snapOf([[1, 1, 13], [2, 1, -1, { active: true }]], [[13, 1, 'Docs', 'green']]));
    const r = cycle(inApp(w, { type: 'moveTabs', tabIds: ['t2'], groupId: 'g3', index: 0 }), { workspaceChanged: true });
    expect(r.ops[0]).toMatchObject({ type: 'group', chromeTabIds: [2] });
    expect(r.ops.filter((o) => o.type === 'update')).toEqual([]);
  });

  it('appWins: app membership pushed, but Ungrouped tabs in a Chrome group are adopted', () => {
    const w = cycle({
      state: stateWith(tab('t1', 'g1'), tab('t2', 'g2'), tab('t3', 'u1'), tab('t4', 'u2'), tab('t5', 'g2')), mem: emptyMemory,
      snap: snapOf([[1, 1, 11], [2, 1, 11], [3, 1, 11], [4, 1, 12], [5, 1]], [[11, 1, 'Work', 'blue'], [12, 1, 'New', 'pink']]),
    }, { appWins: true });
    expect([tiles(w, 'g1'), tiles(w, 'g2')]).toEqual([['t1', 't3'], ['t2', 't5']]);
    expect(newGroups(w)).toMatchObject([{ title: 'New', color: 'pink', tabIds: ['t4'], workspaceId: 'w1' }]);
    expect(w.ops).toEqual([{ type: 'group', chromeTabIds: [2, 5], windowId: 1, groupId: 'g2' }]);
    settle(w);
  });

  it('appWins: title, color and order are pushed for existing bindings, and Chrome ungrouping is undone', () => {
    const w = inChrome(base(), (c) => { Object.assign(c.groupInfo(11), { title: 'C', color: 'pink' }); c.order(11, [3, 2, 1]); c.ungroup([4]); });
    const r = cycle(w, { appWins: true });
    expect(r.unchanged).toBe(true);
    expect(r.ops).toEqual([
      { type: 'group', chromeTabIds: [4], windowId: 1, groupId: 'g2' },
      { type: 'update', chromeGroupId: 11, title: 'Work', color: 'blue' },
      { type: 'order', chromeGroupId: 11, chromeTabIds: [1, 2, 3] },
    ]);
  });

  it('appWins: a Chrome group holding only tabs of other groups is not adopted', () => {
    const w = cycle({ state: stateWith(tab('t1', 'g1')), mem: emptyMemory, snap: snapOf([[1, 1, 11]], [[11, 1, 'Old name', 'pink']]) }, { appWins: true });
    expect(w.unchanged).toBe(true);
    expect(w.ops).toEqual([{ type: 'group', chromeTabIds: [1], windowId: 1, groupId: 'g1' }]);
    settle(w);
  });
});

describe('a create op after appWins that did not take effect', () => {
  const failed = (): World => {
    const w = { state: stateWith(tab('t1', 'g1')), mem: emptyMemory, snap: snapOf([[1, 1, 11], [2, 1]], [[11, 1, 'Old', 'pink']]) };
    const r = merge(w, { appWins: true });
    expect(r.mem.membership).toEqual({ 1: 11 });
    return { ...w, state: structuredClone(r.state), mem: r.mem };
  };
  const create: SyncOp = { type: 'group', chromeTabIds: [1], windowId: 1, groupId: 'g1' };

  it('is emitted again and the app grouping is kept', () => {
    for (const opts of [{}, { appWins: true }]) expect(merge(failed(), opts)).toMatchObject({ ops: [create], unchanged: true });
    settle(failed());
  });

  it('is not given up when Chrome gives the old group the name of an app group', () => {
    const w = inChrome(failed(), (c) => Object.assign(c.groupInfo(11), { title: 'Play', color: 'red' }));
    expect(merge(w)).toMatchObject({ ops: [create], unchanged: true });
  });

  it('becomes an ungroup when the app has moved the tile to Ungrouped', () => {
    const w = inApp(failed(), { type: 'moveTabs', tabIds: ['t1'], groupId: 'u1', index: 0 });
    expect(merge(w)).toMatchObject({ ops: [{ type: 'ungroup', chromeTabIds: [1] }], unchanged: true });
  });

  it('stays with the app for the remembered tab when another tab joins the old group in Chrome', () => {
    const w = cycle(inChrome(withNew(failed(), tab('t3', 'u1')), (c) => c.group([3], 11)));
    expect(tiles(w, 'g1')).toEqual(['t1']);
    expect(newGroups(w)).toMatchObject([{ title: 'Old', tabIds: ['t3'] }]);
    expect(w.ops).toEqual([create]);
  });
});

it('recordCreated fills in the ids of a created group', () => {
  const mem = recordCreated(deepFreeze({ bindings: {}, membership: { 1: -1, 3: -1 }, order: {}, windows: {} }), 'g1', 7, 50, [1, 2], 'Work', 'blue');
  expect(mem).toMatchObject({
    bindings: { 50: { groupId: 'g1', windowId: 7, title: 'Work', color: 'blue' } }, membership: { 1: 50, 2: 50, 3: -1 }, windows: { 1: 7, 2: 7 },
  });
});

// Settling

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Both sides show the same names, colors, membership and order. */
function expectInSync(w: World): void {
  const live = new Map(Object.values(w.state.tabs).filter((t) => t.status === 'open' || t.status === 'asleep').map((t) => [t.chromeTabId!, t]));
  for (const st of w.snap.tabs) {
    const g = w.state.groups[live.get(st.chromeTabId)!.groupId]!;
    if (st.pinned) continue;
    if (st.chromeGroupId === -1) expect(g.kind).toBe('ungrouped');
    else expect(w.mem.bindings[st.chromeGroupId]!.groupId).toBe(g.id);
  }
  for (const cg of w.snap.groups) {
    const g = w.state.groups[w.mem.bindings[cg.chromeGroupId]!.groupId]!;
    expect(cg).toMatchObject({ title: g.title, color: g.color });
    const inChromeOrder = members(w, cg.chromeGroupId);
    const inAppOrder = g.tabIds.map((id) => w.state.tabs[id]!.chromeTabId).filter((id) => id !== undefined && inChromeOrder.includes(id));
    expect(inChromeOrder).toEqual(inAppOrder);
  }
}

class Sim {
  chrome = new FakeChrome({ tabs: [], groups: [] });
  state: AppState = stateWith();
  mem: SyncMemory = emptyMemory;
  closed: number[] = [];
  workspaceChanged = false;
  r: () => number;

  constructor(r: () => number) {
    this.r = r;
    for (let i = 0; i < 8; i++) this.chrome.create(1 + (i % 2));
  }

  int(k: number): number { return Math.floor(this.r() * k); }
  pick<T>(xs: readonly T[]): T | undefined { return xs[this.int(xs.length)]; }
  some<T>(xs: T[]): T[] { return xs.filter(() => this.r() < 0.4).slice(0, 4); }

  editChrome(): void {
    const c = this.chrome;
    const t = this.pick(c.tabs);
    const g = this.pick(c.groups);
    if (!t) { c.create(1); return; }
    const peers = this.some(c.strip(t.windowId)).map((x) => x.chromeTabId);
    switch (this.int(15)) {
      case 0: case 1: c.create(1 + this.int(3)); break;
      case 2: if (!t.pinned) c.create(t.windowId, { openerTabId: t.chromeTabId }); break;
      case 3: c.close(t.chromeTabId); this.closed.push(t.chromeTabId); break;
      case 4: c.setPinned(t.chromeTabId, !t.pinned); break;
      case 5: if (g) g.title = this.pick(['Work', 'Play', 'X', ''])!; break;
      case 6: if (g) g.color = this.pick(COLORS)!; break;
      case 7: c.drag(t.chromeTabId, this.int(9)); break;
      case 8: c.moveToWindow(t.chromeTabId, 1 + this.int(3), this.int(9)); break;
      case 9: case 10: {
        const id = c.group(peers.length ? peers : [t.chromeTabId]);
        Object.assign(c.groupInfo(id), { title: this.pick(['Work', 'Play', 'Docs', ''])!, color: this.pick(['blue', 'red', 'green', 'grey'])! });
        break;
      }
      case 11: if (g) c.group(this.some(c.strip(g.windowId)).map((x) => x.chromeTabId), g.chromeGroupId, g.windowId); break;
      case 12: c.ungroup(peers); break;
      case 13: if (g) c.moveGroupToWindow(g.chromeGroupId, g.windowId === 1 ? 2 : 1); break;
      case 14: c.activate(t.chromeTabId); break;
    }
  }

  editApp(): void {
    const s = this.state;
    const all = Object.values(s.tabs);
    const ids = this.some(all.filter((t) => t.status !== 'inactive')).map((t) => t.id);
    const g = this.pick(Object.values(s.groups))!;
    const ws = this.pick(s.workspaceOrder)!;
    const mode = this.pick(['dissolve', 'close'] as const)!;
    const commands: Command[] = [
      { type: 'moveTabs', tabIds: ids, groupId: g.id, index: this.int(6) },
      { type: 'moveTabs', tabIds: ids.slice(0, 1), groupId: g.id, index: this.int(6) },
      { type: 'moveTabs', tabIds: g.tabIds.slice(-1), groupId: g.id, index: 0 },
      { type: 'moveTabsToWorkspace', tabIds: ids, workspaceId: ws },
      { type: 'createGroup', workspaceId: ws, title: this.pick(['Work', 'New', ''])!, tabIds: ids },
      { type: 'updateGroup', id: g.id, patch: { title: this.pick(['Work', 'Y', ''])! } },
      { type: 'updateGroup', id: g.id, patch: { color: this.pick(COLORS)! } },
      { type: 'deleteGroup', id: g.id, mode }, { type: 'moveGroupToWorkspace', id: g.id, workspaceId: ws },
      { type: 'selectWorkspace', id: ws }, { type: 'createWorkspace', name: 'More' }, { type: 'deleteWorkspace', id: ws, mode },
      { type: 'closeTabs', tabIds: ids.slice(0, 2) }, { type: 'stashTabs', tabIds: ids.slice(0, 2) }, { type: 'stashGroup', id: g.id },
      { type: 'sleepTabs', tabIds: ids }, { type: 'openUrl', url: 'https://opened.test/', groupId: g.id },
      { type: 'openTab', tabId: this.pick(all)?.id ?? '' }, { type: 'undo' },
      { type: 'restoreInactive', tabIds: this.some(all).map((t) => t.id), open: this.r() < 0.5 },
    ];
    const r = apply(s, this.pick(commands)!, ctx);
    if (r.state.activeWorkspaceId !== s.activeWorkspaceId) this.workspaceChanged = true;
    this.state = structuredClone(r.state);
    for (const e of r.effects) this.run(e);
  }

  /** The engine's part: effects reach Chrome, and a created tab is bound to its tile. */
  run(e: Effect): void {
    const c = this.chrome;
    const real = (t: Tab) => c.tabs.find((x) => x.chromeTabId === t.chromeTabId);
    if (e.type === 'close') {
      for (const t of e.tabs) if (real(t)) c.close(t.chromeTabId!);
    } else if (e.type === 'create') {
      const id = c.create(1 + this.int(2), { url: e.url });
      Object.assign(this.state.tabs[e.tabId]!, { chromeTabId: id, windowId: c.tab(id).windowId });
    } else if (e.type === 'discard') {
      for (const t of e.tabs) Object.assign(real(t) ?? {}, { discarded: true });
    } else if (e.type === 'activate' && real(e.tab)) {
      c.activate(e.tab.chromeTabId!);
    }
  }

  /** As if every op had failed: creates are retried for the same tiles, and everything still settles. */
  mergeTwiceWithoutOps(start: World, opts: Opts): void {
    const one = merge(start, opts);
    const two = merge({ ...start, state: one.state, mem: one.mem });
    const creates = one.ops.filter((o) => o.type === 'group' && o.chromeGroupId === undefined);
    for (const t of Object.values(one.state.tabs)) {
      const retried = creates.some((o) => o.type === 'group' && o.chromeTabIds.includes(t.chromeTabId!));
      if (retried) expect(two.state.tabs[t.id]!.groupId).toBe(t.groupId);
    }
    if (creates.length === one.ops.length) expect(two).toMatchObject({ ops: one.ops, unchanged: true });
    expectInSync(settle({ ...start, state: two.state, mem: two.mem }));
  }

  sync(): void {
    const before = this.chrome.snapshot();
    const info = { closedByUser: this.closed, replaced: [], startup: false };
    const { state } = ingest(this.state, before, info, ctx);
    const opts: Opts = { workspaceChanged: this.workspaceChanged, appWins: this.r() < 0.05 };
    const forgotten = this.r() < (opts.appWins ? 0.7 : 0.05);
    const start = { state, snap: before, mem: forgotten ? emptyMemory : this.mem };
    this.mergeTwiceWithoutOps(start, opts);
    const w = settle(start, opts);
    expectInSync(w);
    const places = (s: Snapshot) => s.tabs.map((t) => `${t.chromeTabId}@${t.windowId}${t.pinned ? ' pinned' : ''}`).sort();
    expect(places(w.snap)).toEqual(places(before));
    expect(Object.keys(w.state.tabs).sort()).toEqual(Object.keys(state.tabs).sort());
    for (const t of Object.values(state.tabs)) {
      if (t.status === 'ghost' || t.status === 'inactive') expect(w.state.tabs[t.id]).toEqual(t);
    }
    expect(ingest(w.state, w.snap, info, ctx).state).toBe(w.state);
    for (const g of w.snap.groups) {
      const was = before.groups.find((x) => x.chromeGroupId === g.chromeGroupId);
      if (g.collapsed && was?.collapsed === false) expect(w.snap.tabs.some((t) => t.active && t.chromeGroupId === g.chromeGroupId)).toBe(false);
    }
    this.state = w.state;
    this.mem = w.mem;
    this.chrome = new FakeChrome(w.snap);
    this.closed = [];
    this.workspaceChanged = false;
  }
}

describe('settling', () => {
  it('settles: applying the ops to a fake Chrome and merging again yields no ops and an equal state', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const sim = new Sim(rng(seed));
      for (let step = 0; step < 12; step++) {
        try {
          for (let i = 1 + sim.int(4); i > 0; i--) {
            if (sim.r() < 0.5) sim.editChrome();
            else sim.editApp();
          }
          sim.sync();
        } catch (e) {
          throw new Error(`seed ${seed}, step ${step}: ${(e as Error).message}`, { cause: e });
        }
      }
    }
  }, 120_000);
});
