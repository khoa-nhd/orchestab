import { describe, expect, it } from 'vitest';
import { apply } from '../../src/core/apply';
import { createInitialState, DEFAULT_VIEW } from '../../src/core/defaults';
import { HIDDEN_PAGE } from '../../src/core/schema';
import type { AppState, Command, Group, Tab, Widget } from '../../src/core/types';
import { checkInvariants } from './invariants';

let n = 0;
const ctx = { now: 1000, newId: () => `n${++n}` };
type LinksWidget = Extract<Widget, { kind: 'links' }>;

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function tab(id: string, groupId: string, over: Partial<Tab> = {}): Tab {
  return {
    id, groupId, url: `https://${id}.test/`, title: id, status: 'open', chromeTabId: 1, windowId: 1, active: false,
    pinned: false, audible: false, dirty: false, neverSleep: false, lastActiveAt: 0, ...over,
  };
}

function group(id: string, workspaceId: string, tabIds: string[], over: Partial<Group> = {}): Group {
  return {
    id, workspaceId, kind: 'normal', title: id, color: 'blue', tabIds, collapsed: false,
    view: { ...DEFAULT_VIEW }, neverSleep: false, ...over,
  };
}

// w1: tabs board [[u1,g1],[g2],[note N1],[]], frequent [[links L1],[todo T1],[],[]]; g1=[a,b,c] g2=[d]; z inactive. w2 is empty.
function base(): AppState {
  let k = 0;
  const s = createInitialState({ now: 0, newId: () => ['w1', 'u1'][k++]! });
  const w1 = s.workspaces.w1!;
  s.groups.g1 = group('g1', 'w1', ['a', 'b', 'c']);
  s.groups.g2 = group('g2', 'w1', ['d'], { color: 'red' });
  for (const id of ['a', 'b', 'c']) s.tabs[id] = tab(id, 'g1');
  s.tabs.d = tab('d', 'g2');
  s.tabs.z = tab('z', 'g1', { status: 'inactive', chromeTabId: undefined, windowId: undefined });
  w1.inactiveTabIds = ['z'];
  w1.boards.tabs = [[{ kind: 'group', id: 'u1' }, { kind: 'group', id: 'g1' }], [{ kind: 'group', id: 'g2' }], [{ kind: 'note', id: 'N1' }], []];
  w1.boards.frequent = [[{ kind: 'links', id: 'L1' }], [{ kind: 'todo', id: 'T1' }], [], []];
  s.widgets.L1 = {
    id: 'L1', workspaceId: 'w1', title: 'Fav', collapsed: false, kind: 'links', view: { ...DEFAULT_VIEW },
    links: [{ id: 'l1', url: 'https://one.test/', title: 'one' }, { id: 'l2', url: 'https://two.test/', title: 'two' }],
  };
  s.widgets.N1 = { id: 'N1', workspaceId: 'w1', title: 'Note', collapsed: false, kind: 'note', text: 'hi' };
  s.widgets.T1 = { id: 'T1', workspaceId: 'w1', title: 'Todo', collapsed: false, kind: 'todo', items: [] };
  s.workspaces.w2 = {
    id: 'w2', name: 'Second', ungroupedId: 'u2', inactiveTabIds: [],
    boards: { tabs: [[{ kind: 'group', id: 'u2' }], [], [], []], frequent: [[], [], [], []] },
  };
  s.groups.u2 = group('u2', 'w2', [], { kind: 'ungrouped', title: 'Ungrouped', color: 'grey' });
  s.workspaceOrder = ['w1', 'w2'];
  checkInvariants(s);
  return s;
}

/** Applies on a deep-frozen input (so any mutation throws) and checks invariants after. */
function run(s: AppState, cmd: Command): AppState {
  deepFreeze(s);
  const r = apply(s, cmd, ctx);
  expect(r.effects).toEqual([]);
  checkInvariants(r.state);
  return r.state;
}

const links = (s: AppState, id = 'L1') => (s.widgets[id] as LinksWidget).links;

describe('workspaces', () => {
  it('trims names and refuses empty workspace names', () => {
    const s = base();
    const created = run(s, { type: 'createWorkspace', name: '  Work  ' });
    const id = created.workspaceOrder[2]!;
    expect(created.workspaces[id]!.name).toBe('Work');
    expect(created.activeWorkspaceId).toBe(id);
    const ung = created.groups[created.workspaces[id]!.ungroupedId]!;
    expect(ung.kind).toBe('ungrouped');
    expect(created.workspaces[id]!.boards.tabs.flat()).toEqual([{ kind: 'group', id: ung.id }]);
    expect(run(s, { type: 'createWorkspace', name: '   ' })).toBe(s);
    expect(run(s, { type: 'renameWorkspace', id: 'w1', name: ' ' })).toBe(s);
    expect(run(s, { type: 'renameWorkspace', id: 'w1', name: ' Home ' }).workspaces.w1!.name).toBe('Home');
    expect(run(s, { type: 'renameWorkspace', id: 'nope', name: 'x' })).toBe(s);
  });

  it('selects and reorders workspaces', () => {
    const s = base();
    expect(run(s, { type: 'selectWorkspace', id: 'w2' }).activeWorkspaceId).toBe('w2');
    expect(run(s, { type: 'selectWorkspace', id: 'w1' })).toBe(s);
    expect(run(s, { type: 'selectWorkspace', id: 'nope' })).toBe(s);
    expect(run(s, { type: 'reorderWorkspaces', order: ['w2', 'w1'] }).workspaceOrder).toEqual(['w2', 'w1']);
    expect(run(s, { type: 'reorderWorkspaces', order: ['w2'] })).toBe(s);
    expect(run(s, { type: 'reorderWorkspaces', order: ['w2', 'w2'] })).toBe(s);
    expect(run(s, { type: 'reorderWorkspaces', order: ['w1', 'w2'] })).toBe(s);
  });
});

describe('groups', () => {
  it('creates a group from dropped tabs', () => {
    const s = base();
    const r = run(s, { type: 'createGroup', workspaceId: 'w1', tabIds: ['a', 'b', 'c', 'a', 'gone', 'z'] });
    const newGroup = Object.values(r.groups).find((g) => !s.groups[g.id])!;
    const source = r.groups.g1!;
    expect(newGroup.tabIds).toEqual(['a', 'b', 'c']);
    expect(source.tabIds).toEqual([]);
  });

  it('puts a new group on the shortest column with an empty title', () => {
    const s = base();
    const r = run(s, { type: 'createGroup', workspaceId: 'w1', tabIds: ['a'] });
    const ng = Object.values(r.groups).find((g) => !s.groups[g.id])!;
    expect(ng.title).toBe('');
    expect(r.tabs.a!.groupId).toBe(ng.id);
    expect(r.tabs.z!.groupId).toBe('g1');
    expect(r.workspaces.w1!.boards.tabs[3]).toEqual([{ kind: 'group', id: ng.id }]);
  });

  it('gives new groups the next unused color and honours column and index', () => {
    let s = base();
    s = run(s, { type: 'createGroup', workspaceId: 'w1' });
    const first = Object.values(s.groups).find((g) => g.workspaceId === 'w1' && !['u1', 'g1', 'g2'].includes(g.id))!;
    expect(first.color).toBe('grey'); // blue and red are used, grey is the first unused
    s = run(s, { type: 'createGroup', workspaceId: 'w1', column: 0, index: 1, title: 'X', color: 'pink' });
    const x = Object.values(s.groups).find((g) => g.title === 'X')!;
    expect(x.color).toBe('pink');
    expect(s.workspaces.w1!.boards.tabs[0]![1]).toEqual({ kind: 'group', id: x.id });
    expect(run(s, { type: 'createGroup', workspaceId: 'nope' })).toBe(s);
  });

  it('keeps an emptied group', () => {
    const state = run(base(), { type: 'moveTabs', tabIds: ['d'], groupId: 'g1', index: 0 });
    expect(state.groups.g2).toBeDefined();
    expect(state.groups.g2!.tabIds).toEqual([]);
  });

  it('updates only valid group fields', () => {
    const s = base();
    const r = run(s, { type: 'updateGroup', id: 'g1', patch: { title: 'New', color: 'nope', collapsed: true, id: 'x' } as never });
    expect(r.groups.g1).toMatchObject({ id: 'g1', title: 'New', color: 'blue', collapsed: true });
    expect(run(s, { type: 'updateGroup', id: 'g1', patch: { title: 'g1' } })).toBe(s);
    expect(run(s, { type: 'updateGroup', id: 'nope', patch: { title: 'x' } })).toBe(s);
    expect(run(s, { type: 'updateGroup', id: 'g1', patch: { view: { layout: 'grid', size: 'L' } } }).groups.g1!.view)
      .toEqual({ layout: 'grid', size: 'L' });
  });

  it('moves a group to another workspace but refuses Ungrouped', () => {
    const s = base();
    const r = run(s, { type: 'moveGroupToWorkspace', id: 'g2', workspaceId: 'w2' });
    expect(r.groups.g2!.workspaceId).toBe('w2');
    expect(r.workspaces.w1!.boards.tabs.flat()).not.toContainEqual({ kind: 'group', id: 'g2' });
    expect(r.workspaces.w2!.boards.tabs.flat()).toContainEqual({ kind: 'group', id: 'g2' });
    expect(run(s, { type: 'moveGroupToWorkspace', id: 'u1', workspaceId: 'w2' })).toBe(s);
    expect(run(s, { type: 'moveGroupToWorkspace', id: 'g2', workspaceId: 'w1' })).toBe(s);
    expect(run(s, { type: 'moveGroupToWorkspace', id: 'g2', workspaceId: 'nope' })).toBe(s);
  });
});

describe('moving tabs', () => {
  it('moves several tabs keeping their given order', () => {
    const r = run(base(), { type: 'moveTabs', tabIds: ['c', 'a'], groupId: 'g2', index: 0 });
    expect(r.groups.g2!.tabIds).toEqual(['c', 'a', 'd']);
    expect(r.groups.g1!.tabIds).toEqual(['b']);
    expect(r.tabs.c!.groupId).toBe('g2');
  });

  it('reorders inside the same group', () => {
    const g = run(base(), { type: 'moveTabs', tabIds: ['a'], groupId: 'g1', index: 2 }).groups.g1!;
    expect(g.tabIds).toEqual(['b', 'a', 'c']); // index counted before removal
  });

  it('clamps out-of-range and NaN indexes and counts duplicates once', () => {
    expect(run(base(), { type: 'moveTabs', tabIds: ['a', 'a'], groupId: 'g2', index: 99 }).groups.g2!.tabIds).toEqual(['d', 'a']);
    expect(run(base(), { type: 'moveTabs', tabIds: ['a'], groupId: 'g2', index: -5 }).groups.g2!.tabIds).toEqual(['a', 'd']);
    expect(run(base(), { type: 'moveTabs', tabIds: ['a'], groupId: 'g2', index: NaN }).groups.g2!.tabIds).toEqual(['d', 'a']);
  });

  it('ignores unknown or inactive tab ids in moveTabs', () => {
    const s = base();
    expect(run(s, { type: 'moveTabs', tabIds: ['gone'], groupId: 'g1', index: 0 })).toEqual(s);
    expect(run(s, { type: 'moveTabs', tabIds: ['z'], groupId: 'g2', index: 0 })).toBe(s);
    expect(run(s, { type: 'moveTabs', tabIds: ['a'], groupId: 'g1', index: 0 })).toBe(s);
    expect(run(s, { type: 'moveTabs', tabIds: ['a', 'gone'], groupId: 'g2', index: 0 }).groups.g2!.tabIds).toEqual(['a', 'd']);
  });

  it('ignores a move to a deleted group', () => {
    const s = base();
    const result = { state: run(s, { type: 'moveTabs', tabIds: ['a'], groupId: 'deleted', index: 0 }) };
    expect(result.state).toEqual(s);
    expect(result.state).toBe(s);
  });

  it('moves tabs to the Ungrouped group of another workspace', () => {
    const s = base();
    const r = run(s, { type: 'moveTabsToWorkspace', tabIds: ['b', 'a', 'z', 'gone'], workspaceId: 'w2' });
    expect(r.groups.u2!.tabIds).toEqual(['b', 'a']);
    expect(r.groups.g1!.tabIds).toEqual(['c']);
    expect(run(r, { type: 'moveTabsToWorkspace', tabIds: ['a'], workspaceId: 'w2' })).toBe(r);
    expect(run(s, { type: 'moveTabsToWorkspace', tabIds: ['a'], workspaceId: 'nope' })).toBe(s);
  });

  it('sets never-sleep on existing tabs only', () => {
    const s = base();
    const r = run(s, { type: 'setNeverSleep', tabIds: ['a', 'gone'], value: true });
    expect(r.tabs.a!.neverSleep).toBe(true);
    expect(r.tabs.b!.neverSleep).toBe(false);
    expect(run(r, { type: 'setNeverSleep', tabIds: ['a'], value: true })).toBe(r);
  });
});

describe('board', () => {
  it('refuses moving a group panel or links widget to the wrong board', () => {
    const s = base();
    const toFrequent = run(s, { type: 'movePanel', workspaceId: 'w1', panel: { kind: 'group', id: 'g1' }, board: 'frequent', column: 0, index: 0 });
    const toTabs = run(s, { type: 'movePanel', workspaceId: 'w1', panel: { kind: 'links', id: 'L1' }, board: 'tabs', column: 0, index: 0 });
    expect(toFrequent).toEqual(s);
    expect(toTabs).toEqual(s);
  });

  it('moves a note between boards', () => {
    const r = run(base(), { type: 'movePanel', workspaceId: 'w1', panel: { kind: 'note', id: 'N1' }, board: 'frequent', column: 3, index: 0 });
    expect(r.workspaces.w1!.boards.frequent.flat()).toContainEqual({ kind: 'note', id: 'N1' });
    expect(r.workspaces.w1!.boards.tabs.flat()).not.toContainEqual({ kind: 'note', id: 'N1' });
    const back = run(r, { type: 'movePanel', workspaceId: 'w1', panel: { kind: 'note', id: 'N1' }, board: 'tabs', column: 0, index: 0 });
    expect(back.workspaces.w1!.boards.tabs.flat()).toContainEqual({ kind: 'note', id: 'N1' });
  });

  it('reorders within a column counting the index before removal', () => {
    const s = base();
    const u1 = { kind: 'group', id: 'u1' } as const;
    const r = run(s, { type: 'movePanel', workspaceId: 'w1', panel: u1, board: 'tabs', column: 0, index: 2 });
    expect(r.workspaces.w1!.boards.tabs[0]).toEqual([{ kind: 'group', id: 'g1' }, u1]);
    expect(run(s, { type: 'movePanel', workspaceId: 'w1', panel: u1, board: 'tabs', column: 0, index: 1 })).toBe(s);
    const far = run(s, { type: 'movePanel', workspaceId: 'w1', panel: { kind: 'group', id: 'g2' }, board: 'tabs', column: 99, index: 99 });
    expect(far.workspaces.w1!.boards.tabs[3]).toEqual([{ kind: 'group', id: 'g2' }]);
    expect(run(s, { type: 'movePanel', workspaceId: 'w1', panel: { kind: 'group', id: 'gone' }, board: 'tabs', column: 0, index: 0 })).toBe(s);
    expect(run(s, { type: 'movePanel', workspaceId: 'w2', panel: { kind: 'group', id: 'g2' }, board: 'tabs', column: 0, index: 0 })).toBe(s);
  });

  it('collapses every panel of one board', () => {
    const s = base();
    const r = run(s, { type: 'setAllCollapsed', workspaceId: 'w1', board: 'tabs', collapsed: true });
    expect([r.groups.u1!.collapsed, r.groups.g1!.collapsed, r.groups.g2!.collapsed, r.widgets.N1!.collapsed]).toEqual([true, true, true, true]);
    expect(r.widgets.L1!.collapsed).toBe(false);
    expect(r.groups.u2!.collapsed).toBe(false);
    expect(run(s, { type: 'setAllCollapsed', workspaceId: 'w1', board: 'tabs', collapsed: false })).toBe(s);
  });

  it('merges overflow columns into the last when columns shrink', () => {
    const r = run(base(), { type: 'updateSettings', patch: { columns: 2 } });
    const board = r.workspaces.w1!.boards.tabs;
    expect(board).toHaveLength(2);
    expect(board[1]).toEqual([{ kind: 'group', id: 'g2' }, { kind: 'note', id: 'N1' }]);
    expect(r.workspaces.w2!.boards.frequent).toHaveLength(2);
    expect(run(r, { type: 'updateSettings', patch: { columns: 5 } }).workspaces.w1!.boards.frequent).toHaveLength(5);
  });
});

describe('widgets', () => {
  it('creates widgets on the shortest column and enforces board rules', () => {
    const s = base();
    const note = run(s, { type: 'createWidget', workspaceId: 'w1', board: 'tabs', kind: 'note' });
    const nid = Object.keys(note.widgets).find((id) => !s.widgets[id])!;
    expect(note.workspaces.w1!.boards.tabs[3]).toEqual([{ kind: 'note', id: nid }]);
    expect(note.widgets[nid]).toMatchObject({ kind: 'note', workspaceId: 'w1', text: '', collapsed: false });
    expect(run(s, { type: 'createWidget', workspaceId: 'w1', board: 'tabs', kind: 'links' })).toBe(s);
    expect(run(s, { type: 'createWidget', workspaceId: 'nope', board: 'tabs', kind: 'note' })).toBe(s);
    const second = run(s, { type: 'createWidget', workspaceId: 'w1', board: 'frequent', kind: 'links' });
    expect(Object.values(second.widgets).filter((w) => w.kind === 'links')).toHaveLength(2);
    const todo = run(s, { type: 'createWidget', workspaceId: 'w1', board: 'frequent', kind: 'todo' });
    expect(Object.values(todo.widgets).filter((w) => w.kind === 'todo')).toHaveLength(2);
  });

  it('updateWidget ignores a patch that fails the widget schema', () => {
    const s = base();
    expect(run(s, { type: 'updateWidget', id: 'N1', patch: { text: 42 } })).toBe(s);
    expect(run(s, { type: 'updateWidget', id: 'gone', patch: { text: 'x' } })).toBe(s);
    const ok = run(s, { type: 'updateWidget', id: 'N1', patch: { text: 'yo', kind: 'todo', id: 'other', workspaceId: 'w2' } });
    expect(ok.widgets.N1).toEqual({ id: 'N1', workspaceId: 'w1', title: 'Note', collapsed: false, kind: 'note', text: 'yo' });
    expect(run(s, { type: 'updateWidget', id: 'N1', patch: { text: 'hi' } })).toBe(s);
  });

  it('updateWidget drops disallowed links from a patch', () => {
    const r = run(base(), {
      type: 'updateWidget', id: 'L1',
      patch: { links: [{ id: 'x', url: 'javascript:alert(1)', title: 'bad' }, { id: 'y', url: 'https://ok.test/', title: 'ok' }] },
    });
    expect(links(r)).toEqual([{ id: 'y', url: 'https://ok.test/', title: 'ok' }]);
  });

  it('deletes a widget from the board', () => {
    const r = run(base(), { type: 'deleteWidget', id: 'N1' });
    expect(r.widgets.N1).toBeUndefined();
    expect(r.workspaces.w1!.boards.tabs.flat()).not.toContainEqual({ kind: 'note', id: 'N1' });
  });
});

describe('links', () => {
  it('addLinks drops disallowed URLs', () => {
    const r = run(base(), {
      type: 'addLinks', widgetId: 'L1', index: 1,
      links: [{ url: 'javascript:alert(1)', title: 'x' }, { url: 'https://new.test/', title: 'New' }, { url: 'data:text/html,hi', title: 'y' }],
    });
    const w = r.widgets.L1 as LinksWidget;
    expect(w.links).toHaveLength(3);
    expect(w.links.map((l) => l.url)).toEqual(['https://one.test/', 'https://new.test/', 'https://two.test/']);
    const s = base();
    expect(run(s, { type: 'addLinks', widgetId: 'L1', index: 0, links: [{ url: 'javascript:1', title: '' }] })).toBe(s);
    expect(run(s, { type: 'addLinks', widgetId: 'N1', index: 0, links: [{ url: 'https://a.test/', title: '' }] })).toBe(s);
  });

  it('addLinks leaves out blank, New Tab and extension pages, and says so', () => {
    const r = apply(base(), {
      type: 'addLinks', widgetId: 'L1', index: 0,
      links: [{ url: 'about:blank', title: '' }, { url: 'https://new.test/', title: 'New' }, { url: 'chrome://new-tab-page/', title: '' }],
    }, ctx);
    expect(links(r.state).map((l) => l.url)).toEqual(['https://new.test/', 'https://one.test/', 'https://two.test/']);
    expect(r.effects).toEqual([{ type: 'notice', message: HIDDEN_PAGE }]);
    const s = base();
    const none = apply(s, { type: 'addLinks', widgetId: 'L1', index: 0, links: [{ url: 'chrome-extension://abc/newtab.html', title: '' }] }, ctx);
    expect(none.state).toBe(s);
    expect(none.effects).toEqual([{ type: 'notice', message: HIDDEN_PAGE }]);
    expect(apply(s, { type: 'addLinks', widgetId: 'L1', index: 0, links: [{ url: 'https://ok.test/', title: '' }] }, ctx).effects).toEqual([]);
  });

  it('pinTabs uses the first links widget, or creates one titled "Links" on the frequent board', () => {
    const s = base();
    const r = run(s, { type: 'pinTabs', tabIds: ['a', 'gone', 'b'], workspaceId: 'w1' });
    expect(links(r).map((l) => l.url)).toEqual(['https://one.test/', 'https://two.test/', 'https://a.test/', 'https://b.test/']);
    expect(links(r)[2]!.title).toBe('a');
    const bare = run(s, { type: 'deleteWidget', id: 'L1' });
    const r2 = run(bare, { type: 'pinTabs', tabIds: ['a'], workspaceId: 'w1' });
    const made = Object.values(r2.widgets).find((w) => w.kind === 'links') as LinksWidget;
    expect(made.title).toBe('Links');
    expect(made.links.map((l) => l.url)).toEqual(['https://a.test/']);
    expect(r2.workspaces.w1!.boards.frequent.flat()).toContainEqual({ kind: 'links', id: made.id });
    expect(run(s, { type: 'pinTabs', tabIds: ['gone'], workspaceId: 'w1' })).toBe(s);
    expect(run(s, { type: 'pinTabs', tabIds: ['a'], workspaceId: 'nope' })).toBe(s);
  });

  it('addLinks and importBookmarks pass over what is not an object', () => {
    const odd = [null, undefined, 3, 'https://s.test/', [], { url: 'https://ok.test/', title: 'Ok' }] as unknown as { url: string; title: string }[];
    expect(links(run(base(), { type: 'addLinks', widgetId: 'L1', index: 0, links: odd })).map((l) => l.url))
      .toEqual(['https://ok.test/', 'https://one.test/', 'https://two.test/']);
    const r = run(base(), {
      type: 'importBookmarks', workspaceId: 'w1',
      folders: [null, 7, {}, { title: 'No list', links: 'x' }, { title: 'Odd', links: odd }] as unknown as { title: string; links: typeof odd }[],
    });
    const added = Object.values(r.widgets).filter((w) => !base().widgets[w.id]) as LinksWidget[];
    expect(added.map((w) => [w.title, w.links.map((l) => l.url)])).toEqual([['Odd', ['https://ok.test/']]]);
    const s = base();
    const none = null as unknown as [];
    expect(run(s, { type: 'addLinks', widgetId: 'L1', index: 0, links: none })).toBe(s);
    expect(run(s, { type: 'importBookmarks', workspaceId: 'w1', folders: none })).toBe(s);
  });

  it('pinTabs takes a tab once, and no address that the widget already has', () => {
    const s = base();
    s.tabs.b!.url = s.tabs.a!.url;
    const r = run(s, { type: 'pinTabs', tabIds: ['a', 'a', 'b', 'c'], workspaceId: 'w1' });
    expect(links(r).map((l) => l.url)).toEqual(['https://one.test/', 'https://two.test/', 'https://a.test/', 'https://c.test/']);
    expect(run(r, { type: 'pinTabs', tabIds: ['c', 'b'], workspaceId: 'w1' })).toBe(r);
    const bare = run(s, { type: 'deleteWidget', id: 'L1' });
    const made = Object.values(run(bare, { type: 'pinTabs', tabIds: ['a', 'b', 'a'], workspaceId: 'w1' }).widgets).find((w) => w.kind === 'links');
    expect((made as LinksWidget).links).toHaveLength(1);
  });

  it('moves and deletes links', () => {
    let s = run(base(), { type: 'createWidget', workspaceId: 'w1', board: 'frequent', kind: 'links' });
    const other = Object.values(s.widgets).find((w) => w.kind === 'links' && w.id !== 'L1')!.id;
    const moved = run(s, { type: 'moveLink', linkId: 'l1', fromWidgetId: 'L1', toWidgetId: other, index: 0 });
    expect(links(moved).map((l) => l.id)).toEqual(['l2']);
    expect(links(moved, other).map((l) => l.id)).toEqual(['l1']);
    const reordered = run(s, { type: 'moveLink', linkId: 'l1', fromWidgetId: 'L1', toWidgetId: 'L1', index: 2 });
    expect(links(reordered).map((l) => l.id)).toEqual(['l2', 'l1']);
    expect(run(s, { type: 'moveLink', linkId: 'l1', fromWidgetId: 'L1', toWidgetId: 'L1', index: 1 })).toBe(s);
    expect(run(s, { type: 'moveLink', linkId: 'nope', fromWidgetId: 'L1', toWidgetId: other, index: 0 })).toBe(s);
    expect(run(s, { type: 'moveLink', linkId: 'l1', fromWidgetId: 'L1', toWidgetId: 'N1', index: 0 })).toBe(s);
    s = run(s, { type: 'deleteLink', widgetId: 'L1', linkId: 'l1' });
    expect(links(s).map((l) => l.id)).toEqual(['l2']);
    expect(run(s, { type: 'deleteLink', widgetId: 'L1', linkId: 'l1' })).toBe(s);
  });

  it('imports one links widget per folder on the shortest frequent columns', () => {
    const s = base();
    const r = run(s, {
      type: 'importBookmarks', workspaceId: 'w1',
      folders: [
        { title: 'Dev', links: [{ url: 'https://dev.test/', title: 'Dev' }, { url: 'javascript:1', title: 'bad' }] },
        { title: 'Empty', links: [{ url: 'javascript:1', title: 'bad' }] },
        { title: ' ', links: [{ url: 'https://x.test/', title: '' }] },
      ],
    });
    const added = Object.values(r.widgets).filter((w) => !s.widgets[w.id]) as LinksWidget[];
    expect(added.map((w) => w.title)).toEqual(['Dev', 'Bookmarks']);
    expect(added[0]!.links).toHaveLength(1);
    expect(added[1]!.links[0]!.title).toBe('https://x.test/');
    expect(r.workspaces.w1!.boards.frequent[2]).toEqual([{ kind: 'links', id: added[0]!.id }]);
    expect(r.workspaces.w1!.boards.frequent[3]).toEqual([{ kind: 'links', id: added[1]!.id }]);
    expect(run(s, { type: 'importBookmarks', workspaceId: 'nope', folders: [] })).toBe(s);
  });
});

describe('settings and misc', () => {
  it('clamps sleepAfterMinutes to 1..1440 and inactiveAfterDays to 1..365', () => {
    const s = base();
    expect(run(s, { type: 'updateSettings', patch: { sleepAfterMinutes: 0 } }).settings.sleepAfterMinutes).toBe(1);
    expect(run(s, { type: 'updateSettings', patch: { sleepAfterMinutes: 99999 } }).settings.sleepAfterMinutes).toBe(1440);
    expect(run(s, { type: 'updateSettings', patch: { inactiveAfterDays: -4 } }).settings.inactiveAfterDays).toBe(1);
    expect(run(s, { type: 'updateSettings', patch: { inactiveAfterDays: 1000 } }).settings.inactiveAfterDays).toBe(365);
    expect(run(s, { type: 'updateSettings', patch: { sleepAfterMinutes: 45 } }).settings.sleepAfterMinutes).toBe(45);
    expect(run(s, { type: 'updateSettings', patch: { sleepAfterMinutes: 0.0001 } }).settings.sleepAfterMinutes).toBe(1);
    expect(run(s, { type: 'updateSettings', patch: { inactiveAfterDays: 2.6 } }).settings.inactiveAfterDays).toBe(3);
  });

  it('ignores bad settings keys and values but applies the good ones', () => {
    const s = base();
    const r = run(s, { type: 'updateSettings', patch: { theme: 'neon', clock: '12h', bogus: 1, columns: 9, sleepAfterMinutes: NaN } as never });
    expect(r.settings).toEqual({ ...s.settings, clock: '12h' });
    expect(run(s, { type: 'updateSettings', patch: { theme: 'bad' } as never })).toBe(s);
    expect(run(s, { type: 'updateSettings', patch: { clock: '24h' } })).toBe(s);
  });

  it('replaceState replaces the state as given', () => {
    const s = base();
    let k = 0;
    const other = createInitialState({ now: 0, newId: () => `r${++k}` });
    expect(run(s, { type: 'replaceState', state: other })).toBe(other);
  });
});
