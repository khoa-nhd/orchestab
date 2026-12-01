import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addGroup, addTab, addWorkspace, baseState, type FakeHost } from './fakeHost';
import { inPanel, item, menuItems, renderApp, tile } from './render';

afterEach(() => { vi.useRealTimers(); });

function state() {
  const s = baseState();
  addWorkspace(s, 'w2', 'Side');
  addGroup(s, 'g1', { title: 'Work' });
  addGroup(s, 'g2', { title: '' }, 2);
  addTab(s, 'g1', 't1');
  addTab(s, 'g1', 't2', { active: true });
  addTab(s, 'g1', 't3', { status: 'asleep' });
  addTab(s, 'g2', 't4');
  return s;
}

function open(setUp?: (host: FakeHost) => void, s = state()) {
  const app = renderApp(s, setUp);
  const { user } = app;
  return {
    ...app,
    tileMenu: (id: string) => user.pointer({ keys: '[MouseRight]', target: tile(id) }),
    groupMenu: (title: string) => user.click(inPanel(title).getByRole('button', { name: `Options of ${title}` })),
    workspaceMenu: (name: string) => user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name }) }),
  };
}

describe('tile menu', () => {
  it('lists every action of an open tab', async () => {
    const { tileMenu } = open();
    await tileMenu('t1');
    expect(menuItems()).toEqual(['Open', 'Sleep', 'Never sleep', 'Pin to Frequent', 'Move to', 'Move to Inactive', 'Close']);
  });

  it.each([
    ['Open', { type: 'openTab', tabId: 't1' }],
    ['Close', { type: 'closeTabs', tabIds: ['t1'] }],
    ['Sleep', { type: 'sleepTabs', tabIds: ['t1'] }],
    ['Move to Inactive', { type: 'stashTabs', tabIds: ['t1'] }],
    ['Never sleep', { type: 'setNeverSleep', tabIds: ['t1'], value: true }],
    ['Pin to Frequent', { type: 'pinTabs', tabIds: ['t1'], workspaceId: 'w1' }],
  ])('%s dispatches', async (name, command) => {
    const { host, user, tileMenu } = open();
    await tileMenu('t1');
    await user.click(item(name));
    expect(host.sent).toEqual([command]);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('an exempt tab shows a check and loses it', async () => {
    const s = state();
    s.tabs.t1!.neverSleep = true;
    const { host, user, tileMenu } = open(undefined, s);
    await tileMenu('t1');
    expect(item('Never sleep').getAttribute('aria-checked')).toBe('true');
    await user.click(item('Never sleep'));
    expect(host.sent).toEqual([{ type: 'setNeverSleep', tabIds: ['t1'], value: false }]);
  });

  it('moves to another group, a new group or a workspace', async () => {
    const { host, user, tileMenu } = open();
    await tileMenu('t1');
    await user.click(item('Move to'));
    const names = within(screen.getByRole('menu', { name: 'Move to' })).getAllByRole('menuitem').map((i) => i.textContent);
    expect(names).toEqual(['Ungrouped', 'Untitled', 'New group', 'Side']);
    await user.click(item('Untitled'));
    expect(host.sent.at(-1)).toEqual({ type: 'moveTabs', tabIds: ['t1'], groupId: 'g2', index: 1 });
    await tileMenu('t2');
    await user.click(item('Move to'));
    await user.click(item('Side'));
    expect(host.sent.at(-1)).toEqual({ type: 'moveTabsToWorkspace', tabIds: ['t2'], workspaceId: 'w2' });
    await tileMenu('t3');
    await user.click(item('Move to'));
    await user.click(item('New group'));
    expect(host.sent.at(-1)).toEqual({ type: 'createGroup', workspaceId: 'w1', tabIds: ['t3'] });
    expect(screen.getByRole('textbox', { name: 'Group name' })).toBe(document.activeElement);
  });

  it('a sleeping tab cannot be put to sleep', async () => {
    const { tileMenu } = open();
    await tileMenu('t3');
    expect(menuItems()).not.toContain('Sleep');
  });

  it('hides what the host cannot do', async () => {
    const { tileMenu, groupMenu, user } = open((host) => {
      host.capabilities = { sleep: false, liveTabs: false, chromeGroups: false, newTabOverride: false };
    });
    await tileMenu('t1');
    expect(menuItems()).toEqual(['Open', 'Pin to Frequent', 'Move to', 'Move to Inactive', 'Close']);
    await user.keyboard('{Escape}');
    await groupMenu('Work');
    expect(menuItems()).toEqual(['Rename', 'Color', 'View', 'Move to workspace', 'Move to Inactive', 'Delete group']);
  });
});

describe('group menu', () => {
  it('lists every action', async () => {
    const { groupMenu } = open();
    await groupMenu('Work');
    expect(menuItems()).toEqual([
      'Rename', 'Color', 'View', 'Never sleep', 'Sleep all', 'Move to workspace', 'Move to Inactive', 'Delete group',
    ]);
  });

  it('Ungrouped offers only what applies to it, and stashes its tabs', async () => {
    const s = state();
    addTab(s, 'u1', 'loose');
    const { host, user, groupMenu } = open(undefined, s);
    await groupMenu('Ungrouped');
    expect(menuItems()).toEqual(['View', 'Never sleep', 'Sleep all', 'Move to Inactive']);
    await user.click(item('Move to Inactive'));
    expect(host.sent).toEqual([{ type: 'stashTabs', tabIds: ['loose'] }]);
  });

  it('a right click on the panel opens it', async () => {
    const { user } = open();
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('heading', { name: 'Work' }) });
    expect(menuItems()).toContain('Delete group');
  });

  it.each([
    [['Never sleep'], { type: 'updateGroup', id: 'g1', patch: { neverSleep: true } }],
    [['Sleep all'], { type: 'sleepTabs', tabIds: ['t1'] }], // t2 is active and t3 sleeps already
    [['Move to Inactive'], { type: 'stashGroup', id: 'g1' }],
    [['Move to workspace', 'Side'], { type: 'moveGroupToWorkspace', id: 'g1', workspaceId: 'w2' }],
    [['Color', 'Cyan'], { type: 'updateGroup', id: 'g1', patch: { color: 'cyan' } }],
    [['View', 'Icon grid'], { type: 'updateGroup', id: 'g1', patch: { view: { layout: 'grid', size: 'M' } } }],
    [['View', 'Large'], { type: 'updateGroup', id: 'g1', patch: { view: { layout: 'list', size: 'L' } } }],
  ])('%j dispatches', async (path, command) => {
    const { host, user, groupMenu } = open();
    await groupMenu('Work');
    for (const name of path) await user.click(item(name));
    expect(host.sent).toEqual([command]);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('the view button shows the current view and changes it', async () => {
    const { host, user } = open();
    await user.click(inPanel('Work').getByRole('button', { name: 'View of Work' }));
    const checked = screen.getAllByRole('menuitemradio').filter((i) => i.getAttribute('aria-checked') === 'true');
    expect(checked.map((i) => i.textContent)).toEqual(['List', 'Medium']);
    await user.click(item('Text only'));
    expect(host.sent).toEqual([{ type: 'updateGroup', id: 'g1', patch: { view: { layout: 'text', size: 'M' } } }]);
  });

  it('Rename edits the title in place', async () => {
    const { host, user, groupMenu } = open();
    await groupMenu('Work');
    await user.click(item('Rename'));
    expect(screen.getByRole('textbox', { name: 'Group name' })).toBe(document.activeElement);
    await user.keyboard('Play{Enter}');
    expect(host.sent).toEqual([{ type: 'updateGroup', id: 'g1', patch: { title: 'Play' } }]);
  });
});

describe('menu keyboard', () => {
  it('arrows move and wrap, Home and End jump, Escape closes and returns focus', async () => {
    const { host, user } = open();
    tile('t1').focus();
    await user.pointer({ keys: '[MouseRight]', target: tile('t1') });
    const focused = () => document.activeElement!.textContent;
    expect(focused()).toBe('Open');
    await user.keyboard('{ArrowDown}');
    expect(focused()).toBe('Sleep');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(focused()).toBe('Close');
    await user.keyboard('{ArrowDown}');
    expect(focused()).toBe('Open');
    await user.keyboard('{End}');
    expect(focused()).toBe('Close');
    await user.keyboard('{Home}');
    expect(focused()).toBe('Open');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(tile('t1'));
    expect(host.sent).toEqual([]);
  });

  it('right opens a submenu, left leaves it, Enter selects', async () => {
    const { host, user, groupMenu } = open();
    await groupMenu('Work');
    await user.keyboard('{ArrowDown}{ArrowRight}');
    expect(document.activeElement!.textContent).toBe('Grey');
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement!.textContent).toBe('Color');
    expect(screen.queryByRole('menu', { name: 'Color' })).toBeNull();
    await user.keyboard('{ArrowRight}{ArrowDown}{ArrowDown}{Enter}');
    expect(host.sent).toEqual([{ type: 'updateGroup', id: 'g1', patch: { color: 'red' } }]);
    expect(document.activeElement).toBe(inPanel('Work').getByRole('button', { name: 'Options of Work' }));
  });

  it('a submenu stays open when the pointer reaches it across another item, and gives its focus back', () => {
    vi.useFakeTimers();
    open();
    const go = (from: Element, to: Element) => {
      fireEvent.pointerOut(from, { relatedTarget: to });
      fireEvent.pointerOver(to, { relatedTarget: from });
    };
    fireEvent.contextMenu(tile('t1'));
    go(document.body, item('Move to'));
    go(item('Move to'), item('Move to Inactive'));
    act(() => { vi.advanceTimersByTime(100); });
    go(item('Move to Inactive'), item('Side'));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(document.activeElement).toBe(item('Side'));
    go(item('Side'), item('Close'));
    act(() => { item('Side').focus(); }); // the keyboard is still at work in there
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(document.activeElement).toBe(item('Move to'));
  });

  it('its button says so while it is open', async () => {
    const { user } = open();
    const button = () => inPanel('Work').getByRole('button', { name: 'Options of Work' });
    const expanded = () => document.querySelectorAll('[aria-haspopup="menu"][aria-expanded="true"]');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    for (const name of ['Options of Work', 'View of Work', 'Color of Work']) {
      await user.click(inPanel('Work').getByRole('button', { name }));
      expect([...expanded()].map((b) => b.getAttribute('aria-label'))).toEqual([name]);
    }
    await user.keyboard('{Escape}');
    expect(expanded()).toHaveLength(0);
  });

  it('a click elsewhere closes it without an action', async () => {
    const { host, user, groupMenu } = open();
    await groupMenu('Work');
    await user.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(host.sent).toEqual([]);
  });

  it('only one menu is open at a time', async () => {
    const { tileMenu, groupMenu } = open();
    await groupMenu('Work');
    await tileMenu('t1');
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(menuItems()).toContain('Open');
  });
});

describe('deleting', () => {
  it('an empty group goes without a question', async () => {
    const s = state();
    addGroup(s, 'g3', { title: 'Empty' });
    const { host, user, groupMenu } = open(undefined, s);
    await groupMenu('Empty');
    await user.click(item('Delete group'));
    expect(host.sent).toEqual([{ type: 'deleteGroup', id: 'g3', mode: 'dissolve' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([['Dissolve', 'dissolve'], ['Close', 'close']])('a group with tabs asks: %s', async (button, mode) => {
    const { host, user, groupMenu } = open();
    await groupMenu('Work');
    await user.click(item('Delete group'));
    const dialog = screen.getByRole('dialog', { name: 'Delete “Work”?' });
    expect(dialog.textContent).toContain('3 tabs');
    expect(host.sent).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: button }));
    expect(host.sent).toEqual([{ type: 'deleteGroup', id: 'g1', mode }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps focus inside, starts on Cancel, and Escape returns to the opener', async () => {
    const { host, user, groupMenu } = open();
    await groupMenu('Work');
    await user.click(item('Delete group'));
    const dialog = screen.getByRole('dialog');
    const focused = () => document.activeElement!.textContent;
    expect(focused()).toBe('Cancel');
    const seen: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
      seen.push(focused());
    }
    expect(new Set(seen)).toEqual(new Set(['Cancel', 'Dissolve', 'Close']));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(inPanel('Work').getByRole('button', { name: 'Options of Work' }));
    expect(host.sent).toEqual([]);
  });

  it('a click on its text leaves Escape and Tab working', async () => {
    const { host, user, groupMenu } = open();
    await groupMenu('Work');
    await user.click(item('Delete group'));
    const dialog = screen.getByRole('dialog');
    const text = within(dialog).getByText(/This group has/);
    await user.click(text);
    await user.tab();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(text);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Dissolve' }));
    await user.click(text);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(host.sent).toEqual([]);
  });

  it('goes away when its group does', async () => {
    const { user, change, groupMenu } = open();
    await groupMenu('Work');
    await user.click(item('Delete group'));
    change((s) => {
      for (const id of s.groups.g1!.tabIds) delete s.tabs[id];
      delete s.groups.g1;
      s.workspaces.w1!.boards.tabs[1] = [];
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a workspace with tabs or Inactive entries asks, an empty one does not, the last one cannot go', async () => {
    const s = state();
    addWorkspace(s, 'w3', 'Parked');
    s.tabs.old = { ...s.tabs.t1!, id: 'old', groupId: 'w3-u', status: 'inactive' };
    s.workspaces.w3!.inactiveTabIds = ['old'];
    const { host, user, workspaceMenu } = open(undefined, s);
    await workspaceMenu('Parked');
    await user.click(item('Delete workspace'));
    await user.click(within(screen.getByRole('dialog', { name: 'Delete “Parked”?' })).getByRole('button', { name: 'Dissolve' }));
    await workspaceMenu('Side');
    await user.click(item('Delete workspace'));
    expect(host.sent).toEqual([
      { type: 'deleteWorkspace', id: 'w3', mode: 'dissolve', targetId: 'w1' }, { type: 'deleteWorkspace', id: 'w2', mode: 'dissolve' },
    ]);
    await workspaceMenu('Main');
    expect(item('Delete workspace').getAttribute('aria-disabled')).toBe('true');
    await user.click(item('Delete workspace'));
    expect(host.sent).toHaveLength(2);
  });
});
