import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState, Origin, Tab } from '../../src/core/types';
import { card, moveTo, pick, pointer, release, settleDrag } from './drag';
import { addGroup, addLinks, addNote, addTab, addWorkspace, baseState } from './fakeHost';
import { item, menuItems, renderApp, tile, tiles } from './render';

const WORK: Origin = { groupId: 'g1', title: 'Old name', color: 'blue', kind: 'normal', index: 0 };
const GONE: Origin = { groupId: 'gone', title: 'Gone', color: 'pink', kind: 'normal', index: 0 };
const LOOSE: Origin = { groupId: 'u1', title: 'Ungrouped', color: 'grey', kind: 'ungrouped', index: 0 };

/** The newest is added last and stands first, as in the state. */
function addEntry(s: AppState, id: string, origin: Origin | undefined, patch: Partial<Tab> = {}, workspaceId = 'w1'): void {
  const ws = s.workspaces[workspaceId]!;
  addTab(s, ws.ungroupedId, id, { status: 'inactive', chromeTabId: undefined, windowId: undefined, ...(origin ? { origin } : {}), ...patch });
  s.groups[ws.ungroupedId]!.tabIds.pop();
  ws.inactiveTabIds.unshift(id);
}

/** Group Work (g1: a b). Inactive, newest first: p (gone), w2 (Work), o (no origin), w1 (Work), l (Ungrouped). */
function filled(): AppState {
  const s = baseState();
  addGroup(s, 'g1', { title: 'Work', color: 'green' });
  addTab(s, 'g1', 'a');
  addTab(s, 'g1', 'b');
  addEntry(s, 'l', LOOSE);
  addEntry(s, 'w1x', WORK);
  addEntry(s, 'o', undefined, { title: '' });
  addEntry(s, 'w2x', WORK);
  addEntry(s, 'p', GONE);
  addWorkspace(s, 'w2', 'Side');
  addWorkspace(s, 'w3', 'Third');
  return s;
}

const drawer = () => screen.getByRole('region', { name: 'Inactive' });
const toggle = () => within(drawer()).getByRole('button', { name: /^Inactive/ });
const open = () => fireEvent.click(toggle());
const entry = (id: string) => document.querySelector<HTMLButtonElement>(`button[data-inactive-id="${id}"]`)!;
const entries = (of: Element = drawer()) => [...of.querySelectorAll<HTMLElement>('[data-inactive-id]')].map((e) => e.dataset.inactiveId);
const section = (title: string) => within(drawer()).getByRole('heading', { name: title }).closest('section')!;
const act_ = (of: Element, name: string) => fireEvent.click(within(of as HTMLElement).getByRole('button', { name }));
const work = () => document.querySelector('[data-panel="group:g1"]')!;
const dialog = () => screen.getByRole('dialog');

afterEach(async () => {
  vi.useRealTimers();
  await settleDrag();
});

describe('the drawer', () => {
  it('drawer is collapsed by default, shows the count, groups entries by origin, and offers Restore, Restore and open, Delete', () => {
    renderApp(filled());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().textContent).toBe('Inactive5');
    expect(entries()).toEqual([]);
    open();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    const sections = [...drawer().querySelectorAll('section')].map((s) => ({
      title: s.querySelector('h3')!.textContent,
      color: s.querySelector<HTMLElement>('.dot')!.dataset.color,
      count: s.querySelector('.panel-count')!.textContent,
      ids: entries(s),
    }));
    expect(sections).toEqual([
      { title: 'Gone', color: 'pink', count: '1', ids: ['p'] },
      { title: 'Work', color: 'green', count: '2', ids: ['w2x', 'w1x'] }, // as the group is now
      { title: 'Ungrouped', color: 'grey', count: '2', ids: ['o', 'l'] },
    ]);
    for (const s of ['Gone', 'Work', 'Ungrouped']) {
      const names = within(section(s)).getAllByRole('button').map((b) => b.textContent).filter((t) => /^(Restore|Delete)/.test(t));
      expect(names.slice(0, 3)).toEqual(['Restore', 'Restore and open', 'Delete']);
    }
    expect(entry('w1x').textContent).toContain('Title w1x');
    expect(entry('w1x').textContent).toContain('w1x.example.com');
    expect(entry('o').textContent).toBe('o.example.com'); // once
    open();
    expect(entries()).toEqual([]);
  });

  it('sections and the whole are restored, opened or not', () => {
    const cases = [
      [() => act_(section('Work'), 'Restore Work'), ['w2x', 'w1x'], false],
      [() => act_(section('Work'), 'Restore and open Work'), ['w2x', 'w1x'], true],
      [() => act_(drawer(), 'Restore all'), ['p', 'w2x', 'o', 'w1x', 'l'], false],
    ] as const;
    for (const [run, tabIds, isOpen] of cases) {
      const { host, unmount } = renderApp(filled());
      open();
      run();
      expect(host.sent).toEqual([{ type: 'restoreInactive', tabIds, open: isOpen }]);
      unmount();
    }
  });

  it('a click on an entry opens it; its menu and its buttons restore and delete it', async () => {
    const { host, user } = renderApp(filled());
    open();
    await user.click(entry('p'));
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'p' }]);
    expect(tiles()).toContain('p');
    await user.click(within(drawer()).getByRole('button', { name: 'Restore Title w1x' }));
    expect(host.sent[1]).toEqual({ type: 'restoreInactive', tabIds: ['w1x'], open: false });
    fireEvent.contextMenu(entry('w2x'));
    expect(menuItems()).toEqual(['Open', 'Restore', 'Delete']);
    await user.click(item('Restore'));
    expect(host.sent[2]).toEqual({ type: 'restoreInactive', tabIds: ['w2x'], open: false });
    fireEvent.contextMenu(entry('l'));
    await user.click(item('Delete'));
    expect(dialog().textContent).toContain('Title l');
    await user.keyboard('{Escape}');
    await user.click(within(drawer()).getByRole('button', { name: 'Delete Title l' }));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(host.sent).toHaveLength(3);
  });

  it('after an entry opens or is restored, the focus goes to the next entry, else the one before, else the toggle', async () => {
    const { user } = renderApp(filled());
    open();
    expect(entries()).toEqual(['p', 'w2x', 'w1x', 'o', 'l']);
    act(() => entry('w1x').focus());
    await user.keyboard('{Enter}'); // opens it
    expect(document.activeElement).toBe(entry('o')); // across sections too
    fireEvent.contextMenu(entry('o'));
    await user.click(item('Restore'));
    expect(entries()).toEqual(['p', 'w2x', 'l']);
    expect(document.activeElement).toBe(entry('l'));
    await user.click(within(drawer()).getByRole('button', { name: 'Restore Title l' }));
    expect(document.activeElement).toBe(entry('w2x')); // the last: the one before
    fireEvent.contextMenu(entry('w2x'));
    await user.click(item('Open'));
    expect(document.activeElement).toBe(entry('p'));
    await user.click(within(drawer()).getByRole('button', { name: 'Restore Title p' }));
    expect(entries()).toEqual([]);
    expect(document.activeElement).toBe(toggle());
  });

  it('belongs to its workspace, and is collapsed again in the next', async () => {
    const s = filled();
    addEntry(s, 'side', undefined, {}, 'w2');
    const { user } = renderApp(s);
    open();
    await user.click(screen.getByRole('button', { name: 'Side' }));
    expect(toggle().textContent).toBe('Inactive1');
    expect(entries()).toEqual([]);
    open();
    expect(entries()).toEqual(['side']);
  });

  it('empty, it says what it is for', () => {
    renderApp(baseState());
    expect(toggle().textContent).toBe('Inactive0');
    open();
    expect(drawer().textContent).toContain('kept here');
    expect(within(drawer()).queryByRole('button', { name: 'Delete all' })).toBeNull();
  });

  it('renders 400 entries, and a change of one tab renders no other entry or tile', () => {
    const s = filled();
    for (let i = 0; i < 400; i++) addEntry(s, `e${i}`, i % 2 ? WORK : GONE);
    const { host, change } = renderApp(s);
    host.faviconUrl.mockClear();
    open();
    expect(entries()).toHaveLength(405);
    expect(host.faviconUrl).toHaveBeenCalledTimes(405); // no tile
    host.faviconUrl.mockClear();
    change((next) => { next.tabs.a!.title = 'New'; });
    expect(host.faviconUrl.mock.calls.map(([url]) => url)).toEqual(['https://a.example.com/']);
    host.faviconUrl.mockClear();
    change((next) => { next.tabs.e7!.title = 'New'; });
    expect(host.faviconUrl.mock.calls.map(([url]) => url)).toEqual(['https://e7.example.com/']);
  });

  it('the marquee does not select entries', async () => {
    renderApp(filled());
    open();
    fireEvent.pointerDown(screen.getByRole('main'), { ...pointer, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 50, clientY: 50 });
    await act(async () => {});
    fireEvent.pointerUp(window, pointer);
    expect(drawer().querySelectorAll('[data-selected]')).toHaveLength(0);
    fireEvent.keyDown(tile('a'), { key: 'Delete' });
    expect(entries()).toHaveLength(5);
  });
});

describe('deleting entries', () => {
  it('deleteInactive asks for confirmation', async () => {
    const { host, user } = renderApp(filled());
    open();
    act_(section('Work'), 'Delete Work');
    expect(dialog().textContent).toContain('2 tabs');
    expect(dialog().textContent).toContain("can't be undone");
    expect(host.sent).toEqual([]);
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(host.sent).toEqual([]);
    expect(entries()).toHaveLength(5);

    act_(section('Work'), 'Delete Work');
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    expect(host.sent).toEqual([{ type: 'deleteInactive', tabIds: ['w2x', 'w1x'] }]);
    expect(document.activeElement).toBe(toggle()); // its button has gone

    act(() => entry('p').focus());
    fireEvent.keyDown(entry('p'), { key: 'Delete' });
    expect(screen.getByRole('dialog', { name: 'Delete “Title p”?' }).textContent).toContain("can't be undone");
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(entry('p'));

    act_(drawer(), 'Delete all');
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    expect(host.sent[1]).toEqual({ type: 'deleteInactive', tabIds: ['p', 'o', 'l'] });
    expect(toggle().textContent).toBe('Inactive0');
  });

  it('only what is still there counts, and the question goes away with the last', () => {
    const { change } = renderApp(filled());
    open();
    act_(section('Work'), 'Delete Work');
    const drop = (id: string) => change((s) => {
      delete s.tabs[id];
      s.workspaces.w1!.inactiveTabIds = s.workspaces.w1!.inactiveTabIds.filter((x) => x !== id);
    });
    drop('w1x');
    expect(dialog().textContent).toContain('1 tab');
    drop('w2x');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('dragging', () => {
  it('tabs are dropped on the drawer, collapsed or not; an entry is not', async () => {
    const { host } = renderApp(filled());
    expect(drawer().textContent).not.toContain('Move to Inactive');
    await pick(tile('a'));
    expect(drawer().textContent).toContain('Move to Inactive');
    await moveTo(toggle());
    await release();
    expect(host.sent).toEqual([{ type: 'stashTabs', tabIds: ['a'] }]);
    expect(drawer().textContent).not.toContain('Move to Inactive');
    await settleDrag();
    open();
    await pick(tile('b'));
    await moveTo(section('Gone'));
    await release();
    expect(host.sent[1]).toEqual({ type: 'stashTabs', tabIds: ['b'] });
    await settleDrag();
    await pick(entry('p'));
    await moveTo(section('Work'));
    await release();
    expect(host.sent).toHaveLength(2);
  });

  it('a group is not dropped on it', async () => {
    const { host } = renderApp(filled());
    await pick(screen.getByRole('heading', { name: 'Work' }));
    await moveTo(toggle());
    await release();
    expect(host.sent).toEqual([]);
  });

  it('entries are dragged out: to a group, a new group, a workspace', async () => {
    const { host } = renderApp(filled());
    open();
    await pick(entry('p'));
    expect(card()!.textContent).toContain('Title p');
    expect(entry('p').closest('li')!.dataset.dragged).toBe('true');
    await moveTo(work());
    await release();
    expect(host.sent[0]).toMatchObject({ type: 'restoreInactive', tabIds: ['p'], open: false, groupId: 'g1' });
    expect(tiles()).toContain('p');
    expect(entries()).not.toContain('p');
    await settleDrag();
    await pick(entry('o'));
    await moveTo(document.querySelector('[data-board="tabs"] [data-column="2"]'));
    await release();
    expect(host.sent[1]).toMatchObject({ type: 'restoreInactive', tabIds: ['o'], open: false, workspaceId: 'w1' });
    await settleDrag();
    await pick(entry('l'));
    await moveTo(screen.getByRole('button', { name: 'Side' }));
    await release();
    expect(host.sent[2]).toEqual({ type: 'restoreInactive', tabIds: ['l'], open: false, groupId: 'w2-u' });
    expect(host.sent).toHaveLength(3);
  });

  it('an entry that is gone before the drop does nothing', async () => { // Review Focus 4
    const { host, change } = renderApp(filled());
    open();
    await pick(entry('p'));
    change((s) => {
      delete s.tabs.p;
      s.workspaces.w1!.inactiveTabIds.shift();
    });
    await moveTo(work());
    await release();
    expect(host.sent).toEqual([]);
  });

  it('renders none of 400 entries and tiles', async () => {
    const s = filled();
    for (let i = 0; i < 200; i++) {
      addTab(s, 'g1', `t${i}`);
      addEntry(s, `e${i}`, GONE);
    }
    const { host } = renderApp(s);
    open();
    await pick(tile('a'));
    await moveTo(toggle());
    host.faviconUrl.mockClear();
    await moveTo(section('Gone'));
    await moveTo(null);
    expect(host.faviconUrl).not.toHaveBeenCalled();
    await release();
  });
});

describe('deleting groups and workspaces', () => {
  const ask = async (name: string, of = filled()) => {
    const view = renderApp(of);
    fireEvent.contextMenu(screen.getByRole('button', { name }));
    await view.user.click(item('Delete workspace'));
    return view;
  };

  it('delete dialog offers Dissolve and Close; an empty group is deleted without a dialog', async () => {
    const s = filled();
    addGroup(s, 'empty', { title: 'Empty' });
    const { host, user } = renderApp(s);
    await user.click(screen.getByRole('button', { name: 'Options of Empty' }));
    await user.click(item('Delete group'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(host.sent).toEqual([{ type: 'deleteGroup', id: 'empty', mode: 'dissolve' }]);
    await user.click(screen.getByRole('button', { name: 'Options of Work' }));
    await user.click(item('Delete group'));
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Close', 'Dissolve']);
    expect(dialog().textContent).toContain('2 tabs');
    expect(within(dialog()).queryByRole('combobox')).toBeNull();
    await user.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(host.sent[1]).toEqual({ type: 'deleteGroup', id: 'g1', mode: 'close' });
  });

  it('a workspace asks where its tabs go: the first other unless another is chosen', async () => {
    const { host, user } = await ask('Main');
    const select = within(dialog()).getByRole<HTMLSelectElement>('combobox', { name: 'Move tabs to' });
    expect([...select.options].map((o) => o.textContent)).toEqual(['Side', 'Third']);
    expect(select.value).toBe('w2');
    expect(dialog().textContent).toContain('2 tabs and 5 in Inactive');
    await user.selectOptions(select, 'Third');
    await user.click(within(dialog()).getByRole('button', { name: 'Dissolve' }));
    expect(host.sent).toEqual([{ type: 'deleteWorkspace', id: 'w1', mode: 'dissolve', targetId: 'w3' }]);
    expect(host.getState().workspaces.w3!.inactiveTabIds).toHaveLength(5);
  });

  it('a workspace that is gone is not a choice any more', async () => {
    const { host, user, change } = await ask('Main');
    await user.selectOptions(within(dialog()).getByRole('combobox'), 'Third');
    change((s) => {
      delete s.workspaces.w3;
      delete s.groups['w3-u'];
      s.workspaceOrder = ['w1', 'w2'];
    });
    await user.click(within(dialog()).getByRole('button', { name: 'Dissolve' }));
    expect(host.sent).toEqual([{ type: 'deleteWorkspace', id: 'w1', mode: 'dissolve', targetId: 'w2' }]);
  });

  it('the focus stays among Cancel, the choice and the other buttons', async () => {
    const { user } = await ask('Main');
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      await user.tab();
      seen.push(document.activeElement!.tagName === 'SELECT' ? 'select' : document.activeElement!.textContent);
    }
    expect(new Set(seen)).toEqual(new Set(['Cancel', 'Close', 'Dissolve', 'select']));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closing sends no target; a workspace with widgets alone needs none', async () => {
    const { host, user, unmount } = await ask('Main');
    await user.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(host.sent).toEqual([{ type: 'deleteWorkspace', id: 'w1', mode: 'close' }]);
    unmount();
    const s = filled();
    addNote(s, 'n', 'Text', { workspaceId: 'w2' });
    await ask('Side', s);
    expect(within(dialog()).queryByRole('combobox')).toBeNull();
    expect(dialog().textContent).toContain('1 widget');
  });

  it('what is not saved in its widgets is mentioned, and saved before they go', async () => {
    const s = filled();
    addNote(s, 'n', 'Old', { board: 'tabs', column: 3 });
    addLinks(s, 'l', ['x']);
    const { host, user } = renderApp(s);
    fireEvent.change(screen.getByRole('textbox', { name: 'n' }), { target: { value: 'New' } });
    await user.click(screen.getByRole('button', { name: 'Frequent' }));
    await user.click(screen.getByRole('button', { name: 'Add a link to l' }));
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Main' }));
    await user.click(item('Delete workspace'));
    expect(dialog().textContent).toContain('2 widgets');
    expect(dialog().textContent).toContain('a link that is not saved yet');
    await user.click(within(dialog()).getByRole('button', { name: 'Close' }));
    const entry_ = host.getState().undo[0]!;
    expect(entry_.widgets).toContainEqual(expect.objectContaining({ id: 'n', text: 'New' }));
    await waitFor(() => expect(host.sent.map((c) => c.type)).toContain('deleteWorkspace'));
  });
});
