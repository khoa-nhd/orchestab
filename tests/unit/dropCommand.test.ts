import { describe, expect, it } from 'vitest';
import { apply } from '../../src/core/apply';
import type { AppState, PanelRef, Widget } from '../../src/core/types';
import { displayColumns, storedCell } from '../../src/ui/columns';
import { dropCommand, reorderCommand, type DragItem, type DropTarget } from '../../src/ui/dnd/dropCommand';
import { besidePointer, inside, insertionAt, type Box } from '../../src/ui/dnd/insertion';
import { addGroup, addTab, addWorkspace, baseState } from '../ui/fakeHost';

const tabs = (...ids: string[]): DragItem => ({ kind: 'tabs', ids });
const group = (id: string): DragItem => ({ kind: 'panel', panel: { kind: 'group', id } });
const onGroup = (groupId: string, index: number): DropTarget => ({ kind: 'group', groupId, index });
const onCell = (column: number, index: number, board: 'tabs' | 'frequent' = 'tabs'): DropTarget => ({ kind: 'cell', board, column, index });
const onWorkspace = (id: string): DropTarget => ({ kind: 'workspace', id });
const ctx = { now: 0, newId: () => 'new' };

/** Main: u1 in column 0, g1 (a b c) and g2 (d) in column 1. Side (w2). Links l1 (x y), l2 and a note n1. */
function board(): AppState {
  const s = baseState();
  addGroup(s, 'g1');
  addGroup(s, 'g2');
  for (const id of ['a', 'b', 'c']) addTab(s, 'g1', id);
  addTab(s, 'g2', 'd');
  addWorkspace(s, 'w2', 'Side');
  const widget = (w: Widget, name: 'tabs' | 'frequent') => {
    s.widgets[w.id] = w;
    s.workspaces.w1!.boards[name][2]!.push({ kind: w.kind, id: w.id });
  };
  const base = { workspaceId: 'w1', title: 'W', collapsed: false };
  const link = (id: string) => ({ id, url: `https://${id}.example.com/`, title: id });
  widget({ ...base, id: 'l1', kind: 'links', links: [link('x'), link('y')], view: { layout: 'list', size: 'M' } }, 'frequent');
  widget({ ...base, id: 'l2', kind: 'links', links: [], view: { layout: 'list', size: 'M' } }, 'frequent');
  widget({ ...base, id: 'n1', kind: 'note', text: '' }, 'tabs');
  return s;
}

describe('dropCommand', () => {
  it('tabs on group -> moveTabs; on tab-board cell -> createGroup at that cell; on workspace -> moveTabsToWorkspace', () => {
    const s = board();
    expect(dropCommand(s, tabs('b', 'a'), onGroup('g2', 1))).toEqual({ type: 'moveTabs', tabIds: ['b', 'a'], groupId: 'g2', index: 1 });
    expect(dropCommand(s, tabs('a', 'd'), onCell(3, 0)))
      .toEqual({ type: 'createGroup', workspaceId: 'w1', tabIds: ['a', 'd'], column: 3, index: 0 });
    expect(dropCommand(s, tabs('a'), onWorkspace('w2'))).toEqual({ type: 'moveTabsToWorkspace', tabIds: ['a'], workspaceId: 'w2' });
    expect(dropCommand(s, tabs('a'), onCell(0, 0, 'frequent'))).toBeNull();
    expect(dropCommand(s, tabs('a'), onCell(9, 0))).toBeNull();
    expect(dropCommand(s, tabs('a'), onGroup('gone', 0))).toBeNull();
    expect(dropCommand(s, tabs('a'), onWorkspace('gone'))).toBeNull();
  });

  it('a new group goes to the workspace that is shown when the tabs are dropped', () => {
    const s = board();
    s.activeWorkspaceId = 'w2';
    expect(dropCommand(s, tabs('a'), onCell(1, 0))).toMatchObject({ type: 'createGroup', workspaceId: 'w2' });
  });

  it('tabs on links -> addLinks and the tabs stay; on inactive -> stashTabs', () => {
    const s = board();
    s.tabs.b!.title = '';
    const command = dropCommand(s, tabs('a', 'b'), { kind: 'links', widgetId: 'l1', index: 1 });
    expect(command).toEqual({
      type: 'addLinks', widgetId: 'l1', index: 1,
      links: [{ url: 'https://a.example.com/', title: 'Title a' }, { url: 'https://b.example.com/', title: 'b.example.com' }],
    });
    expect(apply(s, command!, ctx).state.groups.g1!.tabIds).toEqual(['a', 'b', 'c']);
    expect(dropCommand(s, tabs('a'), { kind: 'links', widgetId: 'n1', index: 0 })).toBeNull();
    expect(dropCommand(s, tabs('a'), { kind: 'links', widgetId: 'gone', index: 0 })).toBeNull();
    expect(dropCommand(s, tabs('c', 'a'), { kind: 'inactive' })).toEqual({ type: 'stashTabs', tabIds: ['c', 'a'] });
  });

  it('Inactive entries on a group, a cell or a workspace -> one restoreInactive; on Inactive nothing', () => {
    const s = apply(board(), { type: 'stashTabs', tabIds: ['a', 'b'] }, ctx).state;
    const into = (where: object) => ({ type: 'restoreInactive', tabIds: ['a'], open: false, ...where });
    expect(dropCommand(s, tabs('a'), onGroup('g2', 1))).toEqual(into({ groupId: 'g2', index: 1 }));
    expect(dropCommand(s, tabs('a'), onGroup('g1', 0))).toEqual(into({ groupId: 'g1', index: 0 }));
    expect(dropCommand(s, tabs('a'), onCell(3, 0))).toEqual(into({ workspaceId: 'w1', column: 3, index: 0 }));
    expect(dropCommand(s, tabs('a'), onWorkspace('w2'))).toEqual(into({ groupId: 'w2-u' }));
    expect(dropCommand(s, tabs('a'), onWorkspace('w1'))).toEqual(into({ groupId: 'u1' }));
    expect(dropCommand(s, tabs('a'), { kind: 'inactive' })).toBeNull();
    expect(dropCommand(s, tabs('a'), onGroup('gone', 0))).toBeNull();
    expect(dropCommand(s, tabs('a'), onWorkspace('gone'))).toBeNull();
    expect(dropCommand(s, tabs('a'), onCell(9, 0))).toBeNull();
    expect(dropCommand(s, tabs('a'), { kind: 'frequent' })).toEqual({ type: 'pinTabs', tabIds: ['a'], workspaceId: 'w1' });
    expect(dropCommand(s, tabs('a', 'c'), onGroup('g2', 0))).toMatchObject({ type: 'moveTabs', tabIds: ['c'] }); // mixed: the open ones
  });

  it('tabs on frequent -> pinTabs and the tabs stay', () => {
    const s = board();
    const command = dropCommand(s, tabs('a', 'd'), { kind: 'frequent' });
    expect(command).toEqual({ type: 'pinTabs', tabIds: ['a', 'd'], workspaceId: 'w1' });
    const after = apply(s, command!, ctx).state;
    expect(after.groups.g1!.tabIds).toEqual(['a', 'b', 'c']);
    expect(after.groups.g2!.tabIds).toEqual(['d']);
  });

  it('group panel on workspace -> moveGroupToWorkspace; panel on cell -> movePanel', () => {
    const s = board();
    const note: DragItem = { kind: 'panel', panel: { kind: 'note', id: 'n1' } };
    expect(dropCommand(s, group('g1'), onWorkspace('w2'))).toEqual({ type: 'moveGroupToWorkspace', id: 'g1', workspaceId: 'w2' });
    expect(dropCommand(s, group('g1'), onCell(0, 1)))
      .toEqual({ type: 'movePanel', workspaceId: 'w1', panel: { kind: 'group', id: 'g1' }, board: 'tabs', column: 0, index: 1 });
    expect(dropCommand(s, note, onCell(0, 0, 'frequent')))
      .toEqual({ type: 'movePanel', workspaceId: 'w1', panel: { kind: 'note', id: 'n1' }, board: 'frequent', column: 0, index: 0 });
    expect(dropCommand(s, group('g1'), onCell(0, 0, 'frequent'))).toBeNull(); // groups live on the tab board
    expect(dropCommand(s, { kind: 'panel', panel: { kind: 'links', id: 'l1' } }, onCell(0, 0))).toBeNull();
    expect(dropCommand(s, group('g1'), onWorkspace('w1'))).toBeNull();
    expect(dropCommand(s, group('g1'), onCell(9, 0))).toBeNull();
    expect(dropCommand(s, group('gone'), onCell(0, 0))).toBeNull();
    expect(dropCommand(s, group('gone'), onWorkspace('w2'))).toBeNull();
    expect(dropCommand(s, note, onWorkspace('w2'))).toBeNull();
    for (const target of [onGroup('g2', 0), { kind: 'inactive' }, { kind: 'frequent' }, { kind: 'links', widgetId: 'l1', index: 0 }] as DropTarget[]) {
      expect(dropCommand(s, group('g1'), target)).toBeNull();
    }
  });

  it('Ungrouped moves on its board but not to another workspace', () => {
    const s = board();
    expect(dropCommand(s, group('u1'), onCell(1, 2))).toMatchObject({ type: 'movePanel', panel: { kind: 'group', id: 'u1' }, column: 1, index: 2 });
    expect(dropCommand(s, group('u1'), onWorkspace('w2'))).toBeNull();
    s.activeWorkspaceId = 'w2';
    expect(dropCommand(s, group('u1'), onCell(1, 0))).toBeNull();
  });

  it('a group on a cell of another workspace goes there first, then to the cell', () => {
    const s = board();
    s.activeWorkspaceId = 'w2';
    const first = dropCommand(s, group('g1'), onCell(0, 0));
    expect(first).toEqual({ type: 'moveGroupToWorkspace', id: 'g1', workspaceId: 'w2' });
    const there = apply(s, first!, ctx).state;
    expect(dropCommand(there, group('g1'), onCell(0, 0))).toMatchObject({ type: 'movePanel', workspaceId: 'w2', column: 0, index: 0 });
    expect(dropCommand(s, group('g1'), onCell(0, 0, 'frequent'))).toBeNull();
  });

  it('link on a links widget -> moveLink; elsewhere -> null', () => {
    const s = board();
    const link = (widgetId: string, linkId: string): DragItem => ({ kind: 'link', widgetId, linkId });
    const on = (widgetId: string, index: number): DropTarget => ({ kind: 'links', widgetId, index });
    expect(dropCommand(s, link('l1', 'x'), on('l2', 0))).toEqual({ type: 'moveLink', linkId: 'x', fromWidgetId: 'l1', toWidgetId: 'l2', index: 0 });
    expect(dropCommand(s, link('l1', 'x'), on('l1', 2))).toEqual({ type: 'moveLink', linkId: 'x', fromWidgetId: 'l1', toWidgetId: 'l1', index: 2 });
    expect(dropCommand(s, link('l1', 'x'), on('l1', 0))).toBeNull();
    expect(dropCommand(s, link('l1', 'x'), on('l1', 1))).toBeNull();
    expect(dropCommand(s, link('l1', 'gone'), on('l2', 0))).toBeNull();
    expect(dropCommand(s, link('n1', 'x'), on('l2', 0))).toBeNull();
    expect(dropCommand(s, link('l1', 'x'), on('n1', 0))).toBeNull();
    for (const target of [onGroup('g1', 0), onCell(0, 0), onWorkspace('w2'), { kind: 'frequent' }, { kind: 'inactive' }] as DropTarget[]) {
      expect(dropCommand(s, link('l1', 'x'), target)).toBeNull();
    }
  });

  it('returns null for a drop that changes nothing', () => {
    const s = board();
    expect(dropCommand(s, tabs('b'), onGroup('g1', 1))).toBeNull();
    expect(dropCommand(s, tabs('b'), onGroup('g1', 2))).toBeNull();
    expect(dropCommand(s, tabs('b'), onGroup('g1', 3))).not.toBeNull();
    expect(dropCommand(s, tabs('a', 'b'), onGroup('g1', 1))).toBeNull();
    expect(dropCommand(s, tabs('a', 'c'), onGroup('g1', 1))).not.toBeNull(); // brings c to a
    expect(dropCommand(s, group('g1'), onCell(1, 0))).toBeNull();
    expect(dropCommand(s, group('g1'), onCell(1, 1))).toBeNull();
    expect(dropCommand(s, group('g1'), onCell(1, 2))).not.toBeNull();
    addTab(s, 'w2-u', 'loose');
    expect(dropCommand(s, tabs('loose'), onWorkspace('w2'))).toBeNull();
  });

  it('returns null when every dragged tab no longer exists, and drops only the missing ones otherwise', () => { // Review Focus 4
    const s = board();
    const targets: DropTarget[] = [
      onGroup('g2', 0), onCell(3, 0), onWorkspace('w2'), { kind: 'links', widgetId: 'l1', index: 0 }, { kind: 'frequent' }, { kind: 'inactive' },
    ];
    for (const target of targets) {
      expect(dropCommand(s, tabs('gone', 'gone too'), target)).toBeNull();
      expect(dropCommand(s, tabs(), target)).toBeNull();
      const command = dropCommand(s, tabs('gone', 'b', 'gone too', 'b'), target)!;
      if (command.type === 'addLinks') expect(command.links).toEqual([{ url: 'https://b.example.com/', title: 'Title b' }]);
      else expect(command).toMatchObject({ tabIds: ['b'] });
    }
  });

  it('leaves inactive tabs that come along with others where they are', () => {
    const s = board();
    s.tabs.a!.status = 'inactive';
    s.groups.g1!.tabIds = ['b', 'c'];
    s.workspaces.w1!.inactiveTabIds = ['a'];
    for (const target of [onGroup('g2', 0), onCell(3, 0), onWorkspace('w2'), { kind: 'inactive' }] as DropTarget[]) {
      expect(dropCommand(s, tabs('a', 'b'), target)).toMatchObject({ tabIds: ['b'] });
    }
  });

  it('never changes the state it is given', () => {
    const s = board();
    const before = structuredClone(s);
    dropCommand(s, tabs('a'), onGroup('g2', 0));
    dropCommand(s, group('g1'), onCell(0, 0));
    expect(s).toEqual(before);
  });

  it('workspaces are reordered by an index counted before removal', () => {
    const s = board();
    addWorkspace(s, 'w3', 'Third');
    expect(reorderCommand(s, 'w1', 2)).toEqual({ type: 'reorderWorkspaces', order: ['w2', 'w1', 'w3'] });
    expect(reorderCommand(s, 'w3', 0)).toEqual({ type: 'reorderWorkspaces', order: ['w3', 'w1', 'w2'] });
    expect(reorderCommand(s, 'w1', 3)).toEqual({ type: 'reorderWorkspaces', order: ['w2', 'w3', 'w1'] });
    expect(reorderCommand(s, 'w1', 0)).toBeNull();
    expect(reorderCommand(s, 'w1', 1)).toBeNull();
    expect(reorderCommand(s, 'gone', 1)).toBeNull();
  });
});

describe('folded columns', () => {
  const ref = (id: string): PanelRef => ({ kind: 'group', id });
  const columns = [[ref('A'), ref('B')], [ref('C')], [], [ref('D'), ref('E')], [], []];
  const show = (visible: number) => displayColumns(columns, visible).map((c) => c.map((p) => p.id).join(''));

  it('shows column i in column i % n', () => {
    expect(show(6)).toEqual(['AB', 'C', '', 'DE', '', '']);
    expect(show(3)).toEqual(['ABDE', 'C', '']);
    expect(show(1)).toEqual(['ABCDE']);
  });

  it.each([
    [6, 0, 1, { column: 0, index: 1 }],
    [6, 3, 2, { column: 3, index: 2 }],
    [6, 4, 0, { column: 4, index: 0 }],
    [3, 0, 0, { column: 0, index: 0 }],
    [3, 0, 2, { column: 0, index: 2 }], // between B and D: after B
    [3, 0, 3, { column: 3, index: 1 }], // between D and E
    [3, 0, 4, { column: 3, index: 2 }],
    [3, 0, 99, { column: 3, index: 2 }],
    [3, 2, 0, { column: 2, index: 0 }], // empty
    [1, 0, 3, { column: 1, index: 1 }], // after C
    [1, 0, 4, { column: 3, index: 1 }],
  ])('%i columns shown: place %i/%i is the stored cell %o', (visible, shown, place, cell) => {
    expect(storedCell(columns, visible, shown, place)).toEqual(cell);
  });

  it('the first place belongs to the stored column of the first panel shown', () => {
    expect(storedCell([[], [], [ref('A')], []], 2, 0, 0)).toEqual({ column: 2, index: 0 });
  });

  it('a group dropped at any folded place is shown there', () => {
    for (let visible = 1; visible <= 6; visible++) {
      displayColumns(columns, visible).forEach((shownPanels, shown) => {
        for (let place = 0; place <= shownPanels.length; place++) {
          const s = baseState();
          s.settings.columns = 6;
          s.workspaces.w1!.boards.tabs = structuredClone(columns);
          addTab(s, 'u1', 't');
          const { column, index } = storedCell(s.workspaces.w1!.boards.tabs, visible, shown, place);
          const after = apply(s, dropCommand(s, tabs('t'), onCell(column, index))!, ctx).state;
          const expected = shownPanels.map((p) => p.id);
          expected.splice(place, 0, 'new');
          expect(displayColumns(after.workspaces.w1!.boards.tabs, visible)[shown]!.map((p) => p.id)).toEqual(expected);
        }
      });
    }
  });
});

describe('the card of a drag', () => {
  const card = { width: 200, height: 30 };
  const view = { width: 1000, height: 600 };
  it.each([
    [100, 100, 112, 112], [990, 100, 792, 112], [100, 590, 112, 548], [999, 599, 792, 557], [0, 0, 12, 12], [-50, -50, 8, 8],
  ])('pointer %i,%i -> %i,%i: inside the window, and never under the pointer', (x, y, left, top) => {
    expect(besidePointer({ x, y }, card, view)).toEqual({ x: left, y: top });
  });

  it('a place beyond the window is moved inside', () => {
    expect(inside({ x: 900, y: 700 }, card, view)).toEqual({ x: 792, y: 562 });
    expect(inside({ x: -9, y: 20 }, card, view)).toEqual({ x: 8, y: 20 });
  });
});

describe('insertionAt', () => {
  const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
  const list = [box(0, 0, 200, 30), box(0, 30, 200, 30), box(0, 60, 200, 30)];
  const grid = [box(0, 0, 50, 50), box(50, 0, 50, 50), box(100, 0, 50, 50), box(0, 50, 50, 50), box(50, 50, 50, 50)];

  it.each([[-10, 0], [10, 0], [20, 1], [44, 1], [46, 2], [74, 2], [76, 3], [500, 3]])('list: y %i -> %i', (y, index) => {
    expect(insertionAt('list', list, { x: 190, y })!.index).toBe(index);
    expect(insertionAt('text', list, { x: 1, y })!.index).toBe(index);
  });

  it.each([
    [10, 10, 0, 0, 'before'], [30, 10, 1, 1, 'before'], [120, 10, 2, 2, 'before'],
    [140, 10, 3, 2, 'after'], // the end of a row is the place before the next row
    [10, 70, 3, 3, 'before'], [60, 70, 4, 4, 'before'], [90, 70, 5, 4, 'after'], [140, 70, 5, 4, 'after'],
    [10, 900, 3, 3, 'before'], [140, 900, 5, 4, 'after'], [140, -50, 3, 2, 'after'],
  ])('grid: %i,%i -> %i', (x, y, index, at, side) => {
    expect(insertionAt('grid', grid, { x, y })).toEqual({ index, at, side });
    expect(insertionAt('icon', grid, { x, y })).toEqual({ index, at, side });
  });

  it('nothing to measure', () => {
    expect(insertionAt('list', [], { x: 0, y: 0 })).toBeNull();
  });
});
