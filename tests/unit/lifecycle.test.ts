import { describe, expect, it } from 'vitest';
import { apply } from '../../src/core/apply';
import { createInitialState, DEFAULT_VIEW } from '../../src/core/defaults';
import { HIDDEN_PAGE, parseBackup, serializeBackup } from '../../src/core/schema';
import type { AppState, Command, Ctx, Effect, Group, Result, Tab, Workspace } from '../../src/core/types';
import { checkInvariants } from './invariants';

const NOW = 5000;
let n = 0;
const ctx: Ctx = { now: NOW, newId: () => `n${++n}` };
const app: Ctx = { ...ctx, sender: { chromeTabId: 900, windowId: 7, mode: 'app' } };
const newtab: Ctx = { ...ctx, sender: { chromeTabId: 901, windowId: 8, mode: 'newtab' } };

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function tab(id: string, groupId: string, chromeTabId: number, over: Partial<Tab> = {}): Tab {
  return {
    id, groupId, url: `https://${id}.test/`, title: `Title ${id}`, status: 'open', chromeTabId, windowId: 1, active: false,
    pinned: false, audible: false, dirty: false, neverSleep: false, lastActiveAt: 10, ...over,
  };
}

function inactiveTab(id: string, groupId: string, origin: Tab['origin']): Tab {
  const { chromeTabId: _c, windowId: _w, ...rest } = tab(id, groupId, 0);
  return { ...rest, status: 'inactive', origin };
}

function group(id: string, workspaceId: string, tabIds: string[], over: Partial<Group> = {}): Group {
  return {
    id, workspaceId, kind: 'normal', title: `Group ${id}`, color: 'blue', tabIds, collapsed: false,
    view: { ...DEFAULT_VIEW }, neverSleep: false, ...over,
  };
}

// w1 (active): tabs [[u1,g1],[g2],[note N1],[]], frequent [[links L1],[],[],[]].
//   u1=[e]; g1=[a open, b open, c asleep, x ghost with a stale chromeTabId]; g2=[d open and active]; inactive [z from g1 @1].
// w2: u2=[f]; g3=[h]; inactive [y from u2 @0].
function base(): AppState {
  let k = 0;
  const s = createInitialState({ now: 0, newId: () => ['w1', 'u1'][k++]! });
  const w1 = s.workspaces.w1!;
  s.groups.u1!.tabIds = ['e'];
  s.groups.g1 = group('g1', 'w1', ['a', 'b', 'c', 'x']);
  s.groups.g2 = group('g2', 'w1', ['d'], { color: 'red' });
  s.tabs.a = tab('a', 'g1', 1);
  s.tabs.b = tab('b', 'g1', 2, { dirty: true, audible: true });
  s.tabs.c = tab('c', 'g1', 3, { status: 'asleep' });
  s.tabs.x = tab('x', 'g1', 4, { status: 'ghost' });
  s.tabs.d = tab('d', 'g2', 5, { active: true });
  s.tabs.e = tab('e', 'u1', 6);
  s.tabs.z = inactiveTab('z', 'u1', { groupId: 'g1', title: 'Group g1', color: 'blue', kind: 'normal', index: 1 });
  w1.inactiveTabIds = ['z'];
  w1.boards.tabs = [[{ kind: 'group', id: 'u1' }, { kind: 'group', id: 'g1' }], [{ kind: 'group', id: 'g2' }], [{ kind: 'note', id: 'N1' }], []];
  w1.boards.frequent = [[{ kind: 'links', id: 'L1' }], [], [], []];
  s.widgets.L1 = {
    id: 'L1', workspaceId: 'w1', title: 'Fav', collapsed: false, kind: 'links', view: { ...DEFAULT_VIEW },
    links: [{ id: 'l1', url: 'https://one.test/', title: 'one' }],
  };
  s.widgets.N1 = { id: 'N1', workspaceId: 'w1', title: 'Note', collapsed: false, kind: 'note', text: 'hi' };
  s.workspaces.w2 = {
    id: 'w2', name: 'Second', ungroupedId: 'u2', inactiveTabIds: ['y'],
    boards: { tabs: [[{ kind: 'group', id: 'u2' }], [{ kind: 'group', id: 'g3' }], [], []], frequent: [[], [], [], []] },
  };
  s.groups.u2 = group('u2', 'w2', ['f'], { kind: 'ungrouped', title: 'Ungrouped', color: 'grey' });
  s.groups.g3 = group('g3', 'w2', ['h'], { color: 'green' });
  s.tabs.f = tab('f', 'u2', 7);
  s.tabs.h = tab('h', 'g3', 8);
  s.tabs.y = inactiveTab('y', 'u2', { groupId: 'u2', title: 'Ungrouped', color: 'grey', kind: 'ungrouped', index: 0 });
  s.workspaceOrder = ['w1', 'w2'];
  checkInvariants(s);
  return s;
}

/** Applies on a deep-frozen input, checks invariants, and checks that the result is a valid backup. */
function run(s: AppState, cmd: Command, c: Ctx = ctx): Result {
  deepFreeze(s);
  const r = apply(s, cmd, c);
  checkInvariants(r.state);
  const parsed = parseBackup(serializeBackup(r.state));
  expect(parsed.ok ? '' : parsed.error).toBe('');
  return r;
}

function chain(s: AppState, ...cmds: Command[]): AppState {
  return cmds.reduce((acc, cmd) => run(acc, cmd).state, s);
}

function expectNoop(s: AppState, cmd: Command, c: Ctx = ctx): void {
  const r = run(s, cmd, c);
  expect(r.state).toBe(s);
  expect(r.effects).toEqual([]);
}

function ofType<T extends Effect['type']>(r: Result, type: T): Extract<Effect, { type: T }>[] {
  return r.effects.filter((e): e is Extract<Effect, { type: T }> => e.type === type);
}

const closedIds = (r: Result) => ofType(r, 'close').flatMap((e) => e.tabs.map((t) => t.id));
const REF = (id: string) => ({ kind: 'group' as const, id });

function expectDetached(t: Tab): void {
  expect(t).not.toHaveProperty('chromeTabId');
  expect(t).not.toHaveProperty('windowId');
  expect(t).toMatchObject({ active: false, audible: false, dirty: false });
}

describe('openTab', () => {
  it('open/asleep -> activate', () => {
    const s = base();
    const open = run(s, { type: 'openTab', tabId: 'a' });
    expect(open.effects).toEqual([{ type: 'activate', tab: s.tabs.a }]);
    expect(open.state.tabs.a!.lastActiveAt).toBe(NOW);
    const asleep = run(s, { type: 'openTab', tabId: 'c' }, app);
    expect(asleep.effects).toEqual([{ type: 'activate', tab: s.tabs.c }]);
    expect(asleep.state.tabs.c).toEqual({ ...s.tabs.c, status: 'open', lastActiveAt: NOW });
  });

  it('keeps the identical state when activating changes nothing, but still activates', () => {
    const s = base();
    s.tabs.a!.lastActiveAt = NOW;
    const r = run(s, { type: 'openTab', tabId: 'a' });
    expect(r.state).toBe(s);
    expect(r.effects).toHaveLength(1);
  });

  it('is a no-op for an unknown id', () => {
    expectNoop(base(), { type: 'openTab', tabId: 'nope' });
    expectNoop(base(), { type: 'openTab', tabId: 'nope' }, newtab);
  });

  it('ghost -> create active in sender.windowId, status open', () => {
    const s = base();
    const r = run(s, { type: 'openTab', tabId: 'x' }, app);
    expect(r.effects).toEqual([{ type: 'create', tabId: 'x', url: 'https://x.test/', active: true, windowId: 7 }]);
    expect(r.state.tabs.x).toMatchObject({ status: 'open', lastActiveAt: NOW, groupId: 'g1' });
    expectDetached(r.state.tabs.x!);
    expect(run(s, { type: 'openTab', tabId: 'x' }).effects).toEqual([
      { type: 'create', tabId: 'x', url: 'https://x.test/', active: true },
    ]);
  });

  it('inactive -> back to its origin group at origin.index, recreating the group if gone, then create', () => {
    const r = run(base(), { type: 'openTab', tabId: 'z' }, app);
    expect(r.state.groups.g1!.tabIds).toEqual(['a', 'z', 'b', 'c', 'x']);
    expect(r.state.workspaces.w1!.inactiveTabIds).toEqual([]);
    expect(r.state.tabs.z).toMatchObject({ status: 'open', groupId: 'g1', lastActiveAt: NOW });
    expect(r.state.tabs.z!.origin).toBeUndefined();
    expect(r.effects).toEqual([{ type: 'create', tabId: 'z', url: 'https://z.test/', active: true, windowId: 7 }]);

    const gone = chain(base(), { type: 'deleteGroup', id: 'g1', mode: 'dissolve' });
    const r2 = run(gone, { type: 'openTab', tabId: 'z' }, app);
    expect(r2.state.groups.g1).toMatchObject({ id: 'g1', title: 'Group g1', color: 'blue', kind: 'normal', workspaceId: 'w1', tabIds: ['z'] });
    expect(r2.state.workspaces.w1!.boards.tabs.flat()).toContainEqual(REF('g1'));
    expect(r2.effects).toEqual([{ type: 'create', tabId: 'z', url: 'https://z.test/', active: true, windowId: 7 }]);
  });

  it('opens an inactive tab that has no origin', () => {
    const s = base();
    delete s.tabs.z!.origin;
    const r = run(s, { type: 'openTab', tabId: 'z' });
    expect(r.state.groups.u1!.tabIds).toEqual(['e', 'z']);
  });

  it('newtab sender + live tab -> activate, then closeChromeTab(sender)', () => {
    const s = base();
    for (const id of ['a', 'c']) {
      expect(run(s, { type: 'openTab', tabId: id }, newtab).effects).toEqual([
        { type: 'activate', tab: s.tabs[id] }, { type: 'closeChromeTab', chromeTabId: 901 },
      ]);
    }
  });

  it('newtab sender + ghost -> navigate sender, tab takes sender.chromeTabId', () => {
    const r = run(base(), { type: 'openTab', tabId: 'x' }, newtab);
    expect(r.effects).toEqual([{ type: 'navigate', chromeTabId: 901, tabId: 'x', url: 'https://x.test/' }]);
    expect(r.state.tabs.x).toMatchObject({ status: 'open', chromeTabId: 901, windowId: 8, active: true, lastActiveAt: NOW });
  });

  it('newtab sender + inactive -> navigate sender', () => {
    const r = run(base(), { type: 'openTab', tabId: 'z' }, newtab);
    expect(r.effects).toEqual([{ type: 'navigate', chromeTabId: 901, tabId: 'z', url: 'https://z.test/' }]);
    expect(r.state.tabs.z).toMatchObject({ status: 'open', groupId: 'g1', chromeTabId: 901, windowId: 8, active: true });
  });

  it('never closes or reuses a newtab sender that a live tab has already taken over', () => {
    const taken = run(base(), { type: 'openTab', tabId: 'x' }, newtab).state;
    expect(run(taken, { type: 'openTab', tabId: 'x' }, newtab).effects.map((e) => e.type)).toEqual(['activate']);
    const other = run(taken, { type: 'openTab', tabId: 'z' }, newtab);
    expect(other.effects).toEqual([{ type: 'create', tabId: 'z', url: 'https://z.test/', active: true, windowId: 8 }]);
    expect(other.state.tabs.x!.chromeTabId).toBe(901);
    expect(other.state.tabs.z!.chromeTabId).toBeUndefined();
  });

  it('a ghost with a stale id equal to the newtab sender does not block it', () => {
    const s = base();
    s.tabs.x!.chromeTabId = 901;
    expect(run(s, { type: 'openTab', tabId: 'x' }, newtab).effects.map((e) => e.type)).toEqual(['navigate']);
  });
});

describe('openUrl', () => {
  it('openUrl with a groupId appends to that group; without one uses Ungrouped of the active workspace', () => {
    const r = run(base(), { type: 'openUrl', url: 'https://new.test/', groupId: 'g3' }, app);
    const id = r.state.groups.g3!.tabIds[1]!;
    expect(r.state.groups.g3!.tabIds).toEqual(['h', id]);
    expect(r.state.tabs[id]).toEqual({
      id, groupId: 'g3', url: 'https://new.test/', title: '', status: 'open', active: false,
      pinned: false, audible: false, dirty: false, neverSleep: false, lastActiveAt: NOW,
    });
    expect(r.state.activeWorkspaceId).toBe('w1');
    expect(r.effects).toEqual([{ type: 'create', tabId: id, url: 'https://new.test/', active: true, windowId: 7 }]);

    const inW2 = chain(base(), { type: 'selectWorkspace', id: 'w2' });
    for (const groupId of [undefined, 'gone']) {
      const r2 = run(inW2, { type: 'openUrl', url: 'https://new.test/', groupId });
      expect(r2.state.groups.u2!.tabIds).toHaveLength(2);
      expect(r2.state.groups.u2!.tabIds[0]).toBe('f');
      expect(r2.effects).toEqual([{ type: 'create', tabId: r2.state.groups.u2!.tabIds[1], url: 'https://new.test/', active: true }]);
    }
  });

  it('openUrl from newtab sender navigates the sender', () => {
    const r = run(base(), { type: 'openUrl', url: 'https://new.test/' }, newtab);
    const id = r.state.groups.u1!.tabIds[1]!;
    expect(r.effects).toEqual([{ type: 'navigate', chromeTabId: 901, tabId: id, url: 'https://new.test/' }]);
    expect(r.state.tabs[id]).toMatchObject({ status: 'open', chromeTabId: 901, windowId: 8, active: true });
  });

  it('refuses a disallowed address with a notice', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'not a url', '']) {
      const s = base();
      const r = run(s, { type: 'openUrl', url, groupId: 'g1' }, newtab);
      expect(r.state).toBe(s);
      expect(r.effects).toEqual([{ type: 'notice', message: "That address can't be opened" }]);
    }
  });
});

describe('openUrl of a page that never has a tile', () => {
  it('refuses blank, New Tab and extension pages with a notice', () => {
    for (const url of [
      'about:blank', 'ABOUT:BLANK', 'chrome://newtab', 'chrome://newtab/', 'CHROME://NEWTAB/', 'chrome://new-tab-page/',
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop/app.html',
    ]) {
      const s = base();
      const r = run(s, { type: 'openUrl', url }, app);
      expect(r.state).toBe(s);
      expect(r.effects).toEqual([{ type: 'notice', message: HIDDEN_PAGE }]);
    }
    expect(run(base(), { type: 'openUrl', url: 'chrome://settings/' }, app).effects).toMatchObject([{ type: 'create' }]);
  });
});

describe('closeTabs', () => {
  it('closeTabs removes tiles, emits close, and pushes one undo entry for the batch', () => {
    const s = base();
    const r = run(s, { type: 'closeTabs', tabIds: ['c', 'x', 'a', 'nope', 'z', 'a', 'd'] });
    for (const id of ['a', 'c', 'x', 'd']) expect(r.state.tabs[id]).toBeUndefined();
    expect(r.state.tabs.z).toEqual(s.tabs.z);
    expect(r.state.groups.g1!.tabIds).toEqual(['b']);
    expect(r.state.groups.g2!.tabIds).toEqual([]);
    expect(r.effects).toEqual([{ type: 'close', tabs: [s.tabs.c, s.tabs.a, s.tabs.d] }]);
    expect(r.state.undo).toHaveLength(1);
    expect(r.state.undo[0]).toMatchObject({ at: NOW, label: 'Closed 4 tabs', kind: 'tabs', groups: [], widgets: [] });
    expect(r.state.undo[0]!.tabs).toEqual([
      { tab: s.tabs.c, index: 2 }, { tab: s.tabs.x, index: 3 }, { tab: s.tabs.a, index: 0 }, { tab: s.tabs.d, index: 0 },
    ]);
  });

  it('emits no close for ghosts and is a no-op when nothing is closable', () => {
    const r = run(base(), { type: 'closeTabs', tabIds: ['x'] });
    expect(r.effects).toEqual([]);
    expect(r.state.tabs.x).toBeUndefined();
    expect(r.state.undo).toHaveLength(1);
    expectNoop(base(), { type: 'closeTabs', tabIds: ['nope', 'z'] });
    expectNoop(base(), { type: 'closeTabs', tabIds: [] });
  });

  it('labels a single closed tab with its title or hostname', () => {
    expect(run(base(), { type: 'closeTabs', tabIds: ['a'] }).state.undo[0]!.label).toBe('Closed Title a');
    const s = base();
    s.tabs.a!.title = ' ';
    expect(run(s, { type: 'closeTabs', tabIds: ['a'] }).state.undo[0]!.label).toBe('Closed a.test');
  });
});

describe('undo', () => {
  it('undo of one tab restores group and index and emits create(active:false)', () => {
    const closed = run(base(), { type: 'closeTabs', tabIds: ['b'] }).state;
    const r = run(closed, { type: 'undo' }, app);
    expect(r.state.groups.g1!.tabIds).toEqual(['a', 'b', 'c', 'x']);
    expect(r.state.tabs.b).toMatchObject({ status: 'open', groupId: 'g1', title: 'Title b', lastActiveAt: NOW });
    expectDetached(r.state.tabs.b!);
    expect(r.effects).toEqual([{ type: 'create', tabId: 'b', url: 'https://b.test/', active: false }]);
    expect(r.effects[0]).not.toHaveProperty('windowId');
    expect(r.state.undo).toEqual([]);
    expect(run(closed, { type: 'undo' }, newtab).effects).toEqual(r.effects);
  });

  it('undo of several tabs or a group/workspace restores ghosts and emits no create', () => {
    const s = base();
    const several = run(run(s, { type: 'closeTabs', tabIds: ['x', 'c', 'a', 'd'] }).state, { type: 'undo' });
    expect(several.state.groups).toEqual(s.groups);
    const grp = run(run(s, { type: 'deleteGroup', id: 'g1', mode: 'close' }).state, { type: 'undo' });
    expect(grp.state.groups).toEqual(s.groups);
    expect(grp.state.workspaces).toEqual(s.workspaces);
    const wsp = run(run(s, { type: 'deleteWorkspace', id: 'w1', mode: 'close' }).state, { type: 'undo' });
    expect(wsp.state.groups).toEqual(s.groups);
    expect(wsp.state.widgets).toEqual(s.widgets);
    expect(wsp.state.workspaces).toEqual(s.workspaces);
    expect(wsp.state.workspaceOrder).toEqual(['w1', 'w2']);
    expect(wsp.state.activeWorkspaceId).toBe('w2');
    expect(wsp.state.tabs.z).toEqual(s.tabs.z);

    const cases: [Result, string[]][] = [
      [several, ['a', 'c', 'x', 'd']], [grp, ['a', 'b', 'c', 'x']], [wsp, ['a', 'b', 'c', 'x', 'd', 'e']],
    ];
    for (const [r, ids] of cases) {
      expect(r.effects).toEqual([]);
      expect(Object.keys(r.state.tabs).sort()).toEqual(Object.keys(s.tabs).sort());
      for (const id of ids) {
        expect(r.state.tabs[id]).toMatchObject({ status: 'ghost', url: s.tabs[id]!.url, lastActiveAt: NOW });
        expectDetached(r.state.tabs[id]!);
      }
    }
  });

  it('undo of dissolve moves back tabs that still exist without duplicating them', () => {
    const s = base();
    let d = run(s, { type: 'deleteGroup', id: 'g1', mode: 'dissolve' }).state;
    const full = run(d, { type: 'undo' });
    expect(full.effects).toEqual([]);
    expect(full.state.groups).toEqual(s.groups);
    expect(full.state.workspaces).toEqual(s.workspaces);
    expect(full.state.tabs).toEqual(s.tabs); // still live: chrome ids kept

    // b was stashed, c closed and x moved since: b stays in the drawer, c comes back as a ghost, a and x move back.
    const dissolveId = d.undo[0]!.id;
    d = chain(d, { type: 'stashTabs', tabIds: ['b'] }, { type: 'closeTabs', tabIds: ['c'] }, { type: 'moveTabs', tabIds: ['x'], groupId: 'g3', index: 0 });
    const r = run(d, { type: 'undo', entryId: dissolveId });
    expect(r.effects).toEqual([]);
    expect(r.state.groups.g1!.tabIds).toEqual(['a', 'c', 'x']);
    expect(r.state.groups.g3!.tabIds).toEqual(['h']);
    expect(r.state.tabs.b!.status).toBe('inactive');
    expect(r.state.tabs.c!.status).toBe('ghost');
    expect(r.state.tabs.a).toEqual(s.tabs.a);
    // Undoing the close afterwards must not duplicate c.
    const again = run(r.state, { type: 'undo' });
    expect(again.state.groups).toEqual(r.state.groups);
    expect(again.state.tabs).toEqual(r.state.tabs);
    expect(again.effects).toEqual([]);
    expect(again.state.undo).toEqual([]);
  });

  it('undo of a workspace dissolve brings back groups, tabs, widgets and the drawer', () => {
    const s = base();
    const d = run(s, { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve' }).state;
    const r = run(d, { type: 'undo' });
    expect(r.effects).toEqual([]);
    expect({ ...r.state, activeWorkspaceId: 'w1' }).toEqual(s);
  });

  it('undo of a workspace dissolve leaves entries alone that were opened or stashed meanwhile', () => {
    const d = chain(base(), { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve' }, { type: 'stashTabs', tabIds: ['e'] },
      { type: 'restoreInactive', tabIds: ['z'], open: false }, { type: 'moveTabs', tabIds: ['z'], groupId: 'g3', index: 0 });
    const r = run(d, { type: 'undo' }).state;
    expect(r.workspaces.w2!.inactiveTabIds).toEqual(['e', 'y']);
    expect(r.groups.g3!.tabIds).toEqual(['z', 'h']);
    expect(r.workspaces.w1!.inactiveTabIds).toEqual([]);
  });

  it('undo of a workspace dissolve pulls back a group that was rebuilt elsewhere meanwhile', () => {
    const d = chain(base(), { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve' }, { type: 'restoreInactive', tabIds: ['z'], open: false });
    expect(d.groups.g1!.workspaceId).toBe('w2');
    const r = run(d, { type: 'undo' });
    expect(r.state.groups.g1!.workspaceId).toBe('w1');
    expect([...r.state.groups.g1!.tabIds].sort()).toEqual(['a', 'b', 'c', 'x', 'z']);
    expect(r.state.tabs.z!.status).toBe('ghost');
    expect(r.state.workspaces.w1!.boards).toEqual(base().workspaces.w1!.boards);
  });

  it('undo of a group whose id was rebuilt from Inactive merges into it', () => {
    const d = chain(base(), { type: 'deleteGroup', id: 'g1', mode: 'close' }, { type: 'restoreInactive', tabIds: ['z'], open: false });
    const r = run(d, { type: 'undo' });
    expect([...r.state.groups.g1!.tabIds].sort()).toEqual(['a', 'b', 'c', 'x', 'z']);
  });

  it('undo into a group deleted since: goes to Ungrouped of the active workspace', () => {
    const s = chain(base(), { type: 'closeTabs', tabIds: ['a', 'b'] }, { type: 'deleteGroup', id: 'g1', mode: 'dissolve' },
      { type: 'selectWorkspace', id: 'w2' });
    const r = run(s, { type: 'undo', entryId: s.undo[1]!.id });
    expect(r.state.groups.u2!.tabIds).toEqual(['f', 'a', 'b']);
    expect(r.state.groups.g1).toBeUndefined();
  });

  it('undo of a group whose workspace is gone restores it into the active workspace', () => {
    const s = chain(base(), { type: 'deleteGroup', id: 'g1', mode: 'close' }, { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve' });
    const r = run(s, { type: 'undo', entryId: s.undo[1]!.id });
    expect(r.state.groups.g1).toMatchObject({ workspaceId: 'w2', tabIds: ['a', 'b', 'c', 'x'] });
    expect(r.state.workspaces.w2!.boards.tabs.flat()).toContainEqual(REF('g1'));
  });

  it('undo of a workspace after the number of columns changed keeps every panel', () => {
    for (const columns of [2, 6] as const) {
      for (const mode of ['close', 'dissolve'] as const) {
        const s = chain(base(), { type: 'deleteWorkspace', id: 'w1', mode }, { type: 'updateSettings', patch: { columns } });
        const w1 = run(s, { type: 'undo' }).state.workspaces.w1!;
        expect(w1.boards.tabs).toHaveLength(columns);
        expect(w1.boards.tabs.flat().map((p) => p.id)).toEqual(['u1', 'g1', 'g2', 'N1']);
        expect(w1.boards.frequent.flat().map((p) => p.id)).toEqual(['L1']);
      }
    }
  });

  it('undo of a workspace that already exists adds only what is missing', () => {
    const s = base();
    const deleted = run(s, { type: 'deleteWorkspace', id: 'w1', mode: 'close' }).state;
    const back = structuredClone(run(deleted, { type: 'undo' }).state);
    back.undo = structuredClone(deleted.undo);
    const reduced = chain(back, { type: 'deleteGroup', id: 'g2', mode: 'close' }, { type: 'deleteWidget', id: 'N1' });
    const r = run(reduced, { type: 'undo', entryId: deleted.undo[0]!.id });
    expect(Object.keys(r.state.tabs).sort()).toEqual(Object.keys(s.tabs).sort());
    expect(r.state.groups.g2!.tabIds).toEqual(['d']);
    expect(r.state.widgets.N1).toEqual(s.widgets.N1);
  });

  it('undo rebuilds Ungrouped when an imported workspace entry lacks it', () => {
    const deleted = structuredClone(run(base(), { type: 'deleteWorkspace', id: 'w1', mode: 'close' }).state);
    deleted.undo[0]!.groups = [];
    const r = run(deleted, { type: 'undo' });
    expect(r.state.groups[r.state.workspaces.w1!.ungroupedId]!.kind).toBe('ungrouped');
    for (const id of Object.keys(base().tabs)) expect(r.state.tabs[id]).toBeDefined();
  });

  it('undoes the entry asked for, the newest by default, and ignores an unknown one', () => {
    const s = chain(base(), { type: 'closeTabs', tabIds: ['a'] }, { type: 'closeTabs', tabIds: ['e'] });
    expect(s.undo.map((u) => u.label)).toEqual(['Closed Title e', 'Closed Title a']);
    expect(run(s, { type: 'undo' }).state.undo.map((u) => u.label)).toEqual(['Closed Title a']);
    const r = run(s, { type: 'undo', entryId: s.undo[1]!.id });
    expect(r.state.undo.map((u) => u.label)).toEqual(['Closed Title e']);
    expect(r.state.tabs.a).toBeDefined();
    expectNoop(s, { type: 'undo', entryId: 'nope' });
    expectNoop(base(), { type: 'undo' });
  });

  it('keeps at most 50 undo entries', () => {
    let s = base();
    for (let i = 0; i < 55; i++) {
      s = run(s, { type: 'openUrl', url: `https://t${i}.test/` }).state;
      s = run(s, { type: 'closeTabs', tabIds: [s.groups.u1!.tabIds.at(-1)!] }).state;
    }
    expect(s.undo).toHaveLength(50);
    expect(s.undo[0]!.label).toBe('Closed t54.test');
    expect(s.undo[49]!.label).toBe('Closed t5.test');
  });
});

describe('sleepTabs', () => {
  it('sleepTabs discards open tabs, skips active ones with a notice', () => {
    const s = base();
    s.tabs.e!.active = true;
    const r = run(s, { type: 'sleepTabs', tabIds: ['a', 'd', 'b', 'e', 'c', 'x', 'z', 'a', 'nope'] });
    expect(ofType(r, 'discard')).toEqual([{ type: 'discard', tabs: [s.tabs.a, s.tabs.b] }]);
    expect(ofType(r, 'notice')).toEqual([{ type: 'notice', message: "The active tab can't be put to sleep" }]);
    expect(r.effects).toHaveLength(2);
    expect(r.state.tabs).toEqual({ ...s.tabs, a: { ...s.tabs.a, status: 'asleep' }, b: { ...s.tabs.b, status: 'asleep' } });
  });

  it('emits no discard when nothing is eligible', () => {
    const s = base();
    const r = run(s, { type: 'sleepTabs', tabIds: ['d'] });
    expect(r.state).toBe(s);
    expect(r.effects).toEqual([{ type: 'notice', message: "The active tab can't be put to sleep" }]);
    expectNoop(base(), { type: 'sleepTabs', tabIds: ['c', 'x', 'z', 'nope'] });
  });
});

describe('stash', () => {
  it('stashTabs emits close, records origin, and does not create an undo entry', () => {
    const s = base();
    const r = run(s, { type: 'stashTabs', tabIds: ['x', 'b', 'nope', 'z', 'b', 'f'] });
    expect(r.effects).toEqual([{ type: 'close', tabs: [s.tabs.b, s.tabs.f] }]);
    expect(r.state.undo).toEqual([]);
    expect(r.state.groups.g1!.tabIds).toEqual(['a', 'c']);
    expect(r.state.tabs.b!.origin).toEqual({
      groupId: 'g1', title: 'Group g1', color: 'blue', kind: 'normal', index: 1, neverSleep: false, view: DEFAULT_VIEW,
    });
    expect(r.state.tabs.x!.origin!.index).toBe(3);
    expect(r.state.tabs.f!.origin).toEqual({
      groupId: 'u2', title: 'Ungrouped', color: 'grey', kind: 'ungrouped', index: 0, neverSleep: false, view: DEFAULT_VIEW,
    });
    for (const id of ['x', 'b', 'f']) {
      expect(r.state.tabs[id]!.status).toBe('inactive');
      expectDetached(r.state.tabs[id]!);
    }
    expect(r.state.workspaces.w1!.inactiveTabIds).toHaveLength(3);
    expect(r.state.workspaces.w1!.inactiveTabIds[2]).toBe('z'); // newest first
    expect(r.state.workspaces.w2!.inactiveTabIds).toEqual(['f', 'y']);
  });

  it('emits no close for a ghost and is a no-op for unknown or inactive tabs', () => {
    expect(run(base(), { type: 'stashTabs', tabIds: ['x'] }).effects).toEqual([]);
    expectNoop(base(), { type: 'stashTabs', tabIds: ['nope', 'z'] });
  });

  it('restoring tabs stashed in any order returns the original order', () => {
    const all: Command = { type: 'restoreInactive', tabIds: ['x', 'c', 'b', 'a'], open: false };
    for (const batches of [[['c', 'a', 'x', 'b']], [['a'], ['b'], ['c'], ['x']], [['x'], ['a'], ['c', 'b']], [['a', 'c'], ['b', 'x']]]) {
      const stashed = chain(base(), ...batches.map((tabIds): Command => ({ type: 'stashTabs', tabIds })));
      expect(stashed.groups.g1!.tabIds).toEqual([]);
      expect(chain(stashed, all).groups.g1!.tabIds).toEqual(['a', 'b', 'c', 'x']);
    }
  });

  it('stashes a group tab and an Ungrouped tab of one workspace in one batch exactly once', () => {
    const r = run(base(), { type: 'stashTabs', tabIds: ['a', 'e'] });
    expect(r.state.workspaces.w1!.inactiveTabIds).toEqual(['e', 'a', 'z']);
    expect(r.state.tabs.a!.origin!.groupId).toBe('g1');
    expect(r.state.tabs.e!.origin!.groupId).toBe('u1');
  });

  it('stashGroup removes the group panel; restoreInactive rebuilds it with same id, title and color', () => {
    const s = base();
    const st = run(s, { type: 'stashGroup', id: 'g1' });
    expect(closedIds(st)).toEqual(['a', 'b', 'c']);
    expect(st.state.groups.g1).toBeUndefined();
    expect(st.state.workspaces.w1!.boards.tabs.flat()).not.toContainEqual(REF('g1'));
    expect(st.state.workspaces.w1!.inactiveTabIds).toEqual(['a', 'b', 'c', 'x', 'z']);
    expect(st.state.undo).toEqual([]);

    const r = run(st.state, { type: 'restoreInactive', tabIds: ['a', 'b', 'c', 'x'], open: false });
    expect(r.state.groups.g1).toMatchObject({
      id: 'g1', title: 'Group g1', color: 'blue', kind: 'normal', workspaceId: 'w1', tabIds: ['a', 'b', 'c', 'x'],
    });
    expect(r.state.workspaces.w1!.boards.tabs.flat().filter((p) => p.id === 'g1')).toHaveLength(1);
    expect(r.state.workspaces.w1!.inactiveTabIds).toEqual(['z']);
  });

  it('a group rebuilt from Inactive keeps its Never sleep and its view', () => {
    const view = { layout: 'grid', size: 'L' } as const;
    const s = chain(base(), { type: 'updateGroup', id: 'g1', patch: { neverSleep: true, view } });
    const st = run(s, { type: 'stashGroup', id: 'g1' });
    expect(st.state.tabs.a!.origin).toMatchObject({ neverSleep: true, view });
    const r = run(st.state, { type: 'restoreInactive', tabIds: ['a', 'b'], open: false });
    expect(r.state.groups.g1).toMatchObject({ neverSleep: true, view, tabIds: ['a', 'b'] });
    expect(r.state.groups.g1!.view).not.toBe(r.state.tabs.b!.origin?.view); // a copy, not shared
  });

  it('a group rebuilt from an entry made before origins kept them gets the defaults', () => {
    const r = run(chain(base(), { type: 'deleteGroup', id: 'g1', mode: 'dissolve' }), { type: 'restoreInactive', tabIds: ['z'], open: false });
    expect(r.state.groups.g1).toMatchObject({ neverSleep: false, view: DEFAULT_VIEW, tabIds: ['z'] });
  });

  it('stashGroup refuses Ungrouped, an empty group and an unknown one', () => {
    expectNoop(base(), { type: 'stashGroup', id: 'u1' });
    expectNoop(base(), { type: 'stashGroup', id: 'nope' });
    expectNoop(chain(base(), { type: 'moveTabs', tabIds: ['d'], groupId: 'g1', index: 0 }), { type: 'stashGroup', id: 'g2' });
  });

  it('stashWorkspace stashes every tab and keeps the workspace', () => {
    const s = base();
    const r = run(s, { type: 'stashWorkspace', id: 'w1' });
    expect(r.state.workspaces.w1).toBeDefined();
    expect(r.state.activeWorkspaceId).toBe('w1');
    expect(r.state.workspaceOrder).toEqual(['w1', 'w2']);
    expect([...r.state.workspaces.w1!.inactiveTabIds].sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'x', 'z']);
    expect(closedIds(r).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(r.state.undo).toEqual([]);
    expect(r.state.tabs.f).toEqual(s.tabs.f);
    const back = chain(r.state, { type: 'restoreInactive', tabIds: r.state.workspaces.w1!.inactiveTabIds.filter((t) => t !== 'z'), open: false });
    for (const g of ['u1', 'g1', 'g2']) expect(back.groups[g]!.tabIds).toEqual(s.groups[g]!.tabIds);
    expectNoop(r.state, { type: 'stashWorkspace', id: 'w1' });
    expectNoop(s, { type: 'stashWorkspace', id: 'nope' });
  });
});

describe('restoreInactive', () => {
  it('restoreInactive open:false -> ghosts, no effects; open:true -> one create per tab, only the first active', () => {
    const st = run(base(), { type: 'stashTabs', tabIds: ['a', 'b', 'c'] }).state;
    const closed = run(st, { type: 'restoreInactive', tabIds: ['a', 'b', 'c'], open: false }, newtab);
    expect(closed.effects).toEqual([]);
    for (const id of ['a', 'b', 'c']) {
      expect(closed.state.tabs[id]).toMatchObject({ status: 'ghost', groupId: 'g1', lastActiveAt: NOW });
      expect(closed.state.tabs[id]!.origin).toBeUndefined();
      expectDetached(closed.state.tabs[id]!);
    }
    const open = run(st, { type: 'restoreInactive', tabIds: ['b', 'nope', 'x', 'a', 'b', 'c'], open: true }, app);
    expect(open.effects).toEqual([
      { type: 'create', tabId: 'b', url: 'https://b.test/', active: true, windowId: 7 },
      { type: 'create', tabId: 'a', url: 'https://a.test/', active: false, windowId: 7 },
      { type: 'create', tabId: 'c', url: 'https://c.test/', active: false, windowId: 7 },
    ]);
    expect(open.state.groups.g1!.tabIds).toEqual(['a', 'b', 'c', 'x']);
    for (const id of ['a', 'b', 'c']) expect(open.state.tabs[id]!.status).toBe('open');
  });

  it('from a newtab sender the first navigates and the rest are created inactive', () => {
    const st = run(base(), { type: 'stashTabs', tabIds: ['a', 'b'] }).state;
    const r = run(st, { type: 'restoreInactive', tabIds: ['a', 'b'], open: true }, newtab);
    expect(r.effects).toEqual([
      { type: 'navigate', chromeTabId: 901, tabId: 'a', url: 'https://a.test/' },
      { type: 'create', tabId: 'b', url: 'https://b.test/', active: false, windowId: 8 },
    ]);
    expect(r.state.tabs.a).toMatchObject({ chromeTabId: 901, windowId: 8, active: true });
  });

  it('uses the holding workspace: its Ungrouped if the origin Ungrouped is gone, a rebuilt group otherwise', () => {
    const s = chain(base(), { type: 'deleteWorkspace', id: 'w2', mode: 'dissolve', targetId: 'w1' });
    expect(s.workspaces.w1!.inactiveTabIds).toContain('y');
    const r = run(s, { type: 'restoreInactive', tabIds: ['y'], open: false }).state;
    expect(r.groups.u1!.tabIds).toEqual(['e', 'f', 'h', 'y']);
    const s2 = chain(base(), { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve' }, { type: 'restoreInactive', tabIds: ['z'], open: false });
    expect(s2.groups.g1).toMatchObject({ workspaceId: 'w2', title: 'Group g1', tabIds: ['z'] });
  });

  it('into a group: at the index, in the order given, also in another workspace; the origin is not rebuilt', () => {
    const st = run(base(), { type: 'stashGroup', id: 'g2' }).state;
    const r = run(st, { type: 'restoreInactive', tabIds: ['z', 'nope', 'd'], open: false, groupId: 'g3', index: 0 });
    expect(r.effects).toEqual([]);
    expect(r.state.groups.g3!.tabIds).toEqual(['z', 'd', 'h']);
    for (const id of ['z', 'd']) {
      expect(r.state.tabs[id]).toMatchObject({ status: 'ghost', groupId: 'g3', lastActiveAt: NOW });
      expect(r.state.tabs[id]!.origin).toBeUndefined();
    }
    expect(r.state.groups.g2).toBeUndefined();
    expect(r.state.workspaces.w1!.inactiveTabIds).toEqual([]);
    expect(run(st, { type: 'restoreInactive', tabIds: ['z'], open: false, groupId: 'g3' }).state.groups.g3!.tabIds).toEqual(['h', 'z']);
    const open = run(st, { type: 'restoreInactive', tabIds: ['z'], open: true, groupId: 'g3', index: 0 }, app);
    expect(ofType(open, 'create').map((e) => e.tabId)).toEqual(['z']);
  });

  it('into a cell: a new group there', () => {
    const st = run(base(), { type: 'stashTabs', tabIds: ['a'] }).state;
    const r = run(st, { type: 'restoreInactive', tabIds: ['z', 'a'], open: false, workspaceId: 'w2', column: 1, index: 0 });
    const [ref] = r.state.workspaces.w2!.boards.tabs[1]!;
    expect(r.state.groups[ref!.id]).toMatchObject({ workspaceId: 'w2', kind: 'normal', title: '', color: 'grey', tabIds: ['z', 'a'] });
    expect(r.state.tabs.z).toMatchObject({ status: 'ghost', groupId: ref!.id });
    expect(r.state.groups.g1!.tabIds).toEqual(['b', 'c', 'x']);
  });

  it('into a group or a workspace that is gone: nothing happens', () => {
    expectNoop(base(), { type: 'restoreInactive', tabIds: ['z'], open: false, groupId: 'nope', index: 0 });
    expectNoop(base(), { type: 'restoreInactive', tabIds: ['z'], open: true, workspaceId: 'nope', column: 0, index: 0 });
    expectNoop(base(), { type: 'restoreInactive', tabIds: ['a'], open: false, workspaceId: 'w1', column: 0, index: 0 });
  });

  it('is a no-op when no id is inactive', () => {
    expectNoop(base(), { type: 'restoreInactive', tabIds: ['a', 'nope'], open: true }, newtab);
  });
});

it('deleteInactive removes permanently, without undo, and skips tabs that are not inactive', () => {
  const r = run(base(), { type: 'deleteInactive', tabIds: ['z', 'a', 'nope', 'z', 'y'] });
  expect(r.state.tabs.z).toBeUndefined();
  expect(r.state.tabs.y).toBeUndefined();
  expect(r.state.tabs.a).toBeDefined();
  expect(r.state.workspaces.w1!.inactiveTabIds).toEqual([]);
  expect(r.state.undo).toEqual([]);
  expect(r.effects).toEqual([]);
  expectNoop(base(), { type: 'deleteInactive', tabIds: ['a', 'nope'] });
});

describe('deleteGroup', () => {
  it('deleteGroup dissolve -> tabs to Ungrouped, close -> closeTabs; Ungrouped is refused', () => {
    const s = base();
    const d = run(s, { type: 'deleteGroup', id: 'g1', mode: 'dissolve' });
    expect(d.effects).toEqual([]);
    expect(d.state.groups.g1).toBeUndefined();
    expect(d.state.groups.u1!.tabIds).toEqual(['e', 'a', 'b', 'c', 'x']);
    expect(d.state.tabs.a).toEqual({ ...s.tabs.a, groupId: 'u1' });
    expect(d.state.undo).toHaveLength(1);
    expect(d.state.undo[0]).toMatchObject({ kind: 'group', at: NOW, groups: [{ group: s.groups.g1, column: 0, index: 1 }] });

    const c = run(s, { type: 'deleteGroup', id: 'g1', mode: 'close' });
    expect(c.effects).toEqual([{ type: 'close', tabs: [s.tabs.a, s.tabs.b, s.tabs.c] }]);
    for (const id of ['a', 'b', 'c', 'x']) expect(c.state.tabs[id]).toBeUndefined();
    expect(c.state.tabs.z).toEqual(s.tabs.z);
    expect(c.state.undo).toHaveLength(1);
    expect(c.state.undo[0]!.kind).toBe('group');
    expect(c.state.undo[0]!.tabs.map((t) => [t.tab.id, t.index])).toEqual([['a', 0], ['b', 1], ['c', 2], ['x', 3]]);

    for (const mode of ['dissolve', 'close'] as const) {
      expectNoop(s, { type: 'deleteGroup', id: 'u1', mode });
      expectNoop(s, { type: 'deleteGroup', id: 'nope', mode });
    }
  });

  it('an inactive tab whose groupId was the removed group stays valid', () => {
    const commands: Command[] = [
      { type: 'deleteGroup', id: 'g1', mode: 'close' }, { type: 'deleteGroup', id: 'g1', mode: 'dissolve' }, { type: 'stashGroup', id: 'g1' },
      { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve' },
    ];
    for (const cmd of commands) {
      const s = base();
      s.tabs.z!.groupId = 'g1';
      const r = run(s, cmd);
      expect(r.state.groups[r.state.tabs.z!.groupId]).toBeDefined();
    }
  });
});

describe('deleteWorkspace', () => {
  it('deleteWorkspace dissolve -> target Ungrouped, inactive entries move too; last workspace is refused', () => {
    const s = base();
    const r = run(s, { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve', targetId: 'w2' });
    expect(r.effects).toEqual([]);
    expect(r.state.workspaces.w1).toBeUndefined();
    expect(r.state.workspaceOrder).toEqual(['w2']);
    expect(r.state.activeWorkspaceId).toBe('w2');
    expect(r.state.groups.u2!.tabIds).toEqual(['f', 'e', 'a', 'b', 'c', 'x', 'd']);
    expect([...r.state.workspaces.w2!.inactiveTabIds].sort()).toEqual(['y', 'z']);
    expect(Object.keys(r.state.tabs).sort()).toEqual(Object.keys(s.tabs).sort());
    expect(r.state.widgets).toEqual({});
    expect(r.state.undo).toHaveLength(1);
    const entry = r.state.undo[0]!;
    expect(entry.kind).toBe('workspace');
    expect(entry.workspace).toEqual({ workspace: s.workspaces.w1, index: 0 });
    expect(entry.widgets.map((w) => w.id).sort()).toEqual(['L1', 'N1']);
    expect(entry.groups.map((g) => g.group.id).sort()).toEqual(['g1', 'g2', 'u1']);

    for (const mode of ['dissolve', 'close'] as const) {
      expectNoop(r.state, { type: 'deleteWorkspace', id: 'w2', mode });
      expectNoop(s, { type: 'deleteWorkspace', id: 'nope', mode });
    }
  });

  it('falls back to the first other workspace for a missing, unknown or own target', () => {
    const s = chain(base(), { type: 'createWorkspace', name: 'Third' });
    for (const targetId of [undefined, 'nope', 'w1']) {
      const r = run(s, { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve', targetId });
      expect(r.state.groups.u2!.tabIds).toContain('a');
    }
    const third = s.activeWorkspaceId;
    const r = run(s, { type: 'deleteWorkspace', id: 'w1', mode: 'dissolve', targetId: third });
    expect(r.state.groups[s.workspaces[third]!.ungroupedId]!.tabIds).toContain('a');
    expect(r.state.activeWorkspaceId).toBe(third);
  });

  it('close removes tabs, inactive tabs and widgets, closes live tabs, and keeps all in one undo entry', () => {
    const r = run(base(), { type: 'deleteWorkspace', id: 'w1', mode: 'close' });
    expect(Object.keys(r.state.tabs).sort()).toEqual(['f', 'h', 'y']);
    expect(r.state.widgets).toEqual({});
    expect(ofType(r, 'close')).toHaveLength(1);
    expect(closedIds(r).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(r.state.undo).toHaveLength(1);
    expect(r.state.undo[0]!.tabs.map((t) => t.tab.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'x', 'z']);
  });

  it('activates the next workspace, else the previous one', () => {
    let s = chain(base(), { type: 'createWorkspace', name: 'Third' }, { type: 'selectWorkspace', id: 'w2' });
    const third = s.workspaceOrder[2]!;
    expect(run(s, { type: 'deleteWorkspace', id: 'w2', mode: 'close' }).state.activeWorkspaceId).toBe(third);
    s = chain(s, { type: 'selectWorkspace', id: third });
    expect(run(s, { type: 'deleteWorkspace', id: third, mode: 'close' }).state.activeWorkspaceId).toBe('w2');
  });

  it('undo reinserts at the old position', () => {
    const s = chain(base(), { type: 'createWorkspace', name: 'Third' });
    const r = chain(s, { type: 'deleteWorkspace', id: 'w2', mode: 'close' }, { type: 'undo' });
    expect(r.workspaceOrder).toEqual(s.workspaceOrder);
    expect(r.workspaces.w2 as Workspace).toEqual(s.workspaces.w2);
    expect(r.activeWorkspaceId).toBe(s.activeWorkspaceId);
  });
});

it('random command sequences keep invariants, valid backups, and never lose a tab', () => {
  let seed = 42;
  const rnd = (k: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % k;
  };
  for (let round = 0; round < 60; round++) {
    let s = base();
    for (let step = 0; step < 40; step++) {
      const pick = (ids: string[]) => ids[rnd(ids.length || 1)] ?? 'none';
      const tabsOf = () => Array.from({ length: 1 + rnd(4) }, () => pick(Object.keys(s.tabs)));
      const g = pick(Object.keys(s.groups));
      const w = pick(Object.keys(s.workspaces));
      const inactive = Object.values(s.tabs).filter((t) => t.status === 'inactive').map((t) => t.id);
      const mode = rnd(2) ? 'close' : 'dissolve';
      const commands: Command[] = [
        { type: 'openTab', tabId: pick(Object.keys(s.tabs)) }, { type: 'openUrl', url: 'https://r.test/', groupId: g },
        { type: 'closeTabs', tabIds: tabsOf() }, { type: 'sleepTabs', tabIds: tabsOf() }, { type: 'stashTabs', tabIds: tabsOf() },
        { type: 'stashGroup', id: g }, { type: 'stashWorkspace', id: w },
        { type: 'restoreInactive', tabIds: [pick(inactive), pick(inactive)], open: rnd(2) === 0 },
        { type: 'deleteInactive', tabIds: [pick(inactive)] }, { type: 'deleteGroup', id: g, mode },
        { type: 'deleteWorkspace', id: w, mode }, { type: 'undo' }, { type: 'undo', entryId: pick(s.undo.map((u) => u.id)) },
        { type: 'undo' }, { type: 'createWorkspace', name: 'W' }, { type: 'createGroup', workspaceId: w, tabIds: tabsOf() },
        { type: 'moveGroupToWorkspace', id: g, workspaceId: w }, { type: 'moveTabs', tabIds: tabsOf(), groupId: g, index: rnd(4) },
        { type: 'updateSettings', patch: { columns: (2 + rnd(5)) as 2 } },
      ];
      const cmd = commands[rnd(commands.length)]!;
      const before = s;
      const r = run(s, cmd, [ctx, app, newtab][rnd(3)]!);
      s = r.state;
      const lost = Object.keys(before.tabs).filter((id) => !s.tabs[id]);
      if (lost.length > 0 && cmd.type !== 'deleteInactive') {
        expect(['closeTabs', 'deleteGroup', 'deleteWorkspace']).toContain(cmd.type);
        const saved = new Set(s.undo[0]!.tabs.map((t) => t.tab.id));
        expect(lost.filter((id) => !saved.has(id))).toEqual([]);
        // Undoing right away brings every one of them back.
        const undone = run(s, { type: 'undo' }).state;
        expect(Object.keys(undone.tabs).sort()).toEqual(Object.keys(before.tabs).sort());
      }
      // Only tabs that leave, or go Inactive, may be closed in Chrome.
      for (const id of closedIds(r)) expect(s.tabs[id]?.status ?? 'inactive').toBe('inactive');
      const live = Object.values(s.tabs).filter((t) => (t.status === 'open' || t.status === 'asleep') && t.chromeTabId !== undefined);
      expect(new Set(live.map((t) => t.chromeTabId)).size).toBe(live.length);
    }
  }
}, 30_000);
