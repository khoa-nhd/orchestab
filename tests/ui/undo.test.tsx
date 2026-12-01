import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState, UndoEntry } from '../../src/core/types';
import { moveTo, pick, release, settleDrag } from './drag';
import { addGroup, addTab, addWorkspace, baseState, type FakeHost } from './fakeHost';
import { item, menuItems, renderApp, tile, tiles } from './render';

function filled(): AppState {
  const s = baseState();
  addGroup(s, 'g1', { title: 'Work' });
  for (const id of ['a', 'b', 'c', 'd', 'e']) addTab(s, 'g1', id);
  addWorkspace(s, 'w2', 'Side');
  addTab(s, 'w2-u', 'x');
  return s;
}

const region = () => document.querySelector<HTMLElement>('.toasts')!;
const toasts = () => [...region().querySelectorAll<HTMLElement>('[data-toast]')];
const messages = () => toasts().map((t) => t.querySelector('span')!.textContent);
const undoButton = (of: HTMLElement) => within(of).getByRole('button', { name: 'Undo' });
const settled = () => act(async () => {});
const close = async (id: string) => {
  fireEvent(tile(id), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  await settled();
};
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const ctrlZ = async (on: Element = document.body, init: KeyboardEventInit = {}) => {
  fireEvent.keyDown(on, { key: 'z', code: 'KeyZ', ctrlKey: true, ...init });
  await settled();
};
const undone = (host: FakeHost) => host.sent.filter((c) => c.type === 'undo');

afterEach(async () => {
  vi.useRealTimers();
  await settleDrag();
});

describe('the undo toast', () => {
  it('closing shows an Undo toast for 8 s; Ctrl+Z outside text fields undoes the latest; Recently closed lists 50', async () => {
    vi.useFakeTimers();
    const s = filled();
    const { host } = renderApp(s);
    await close('a');
    expect(messages()).toEqual(['Closed Title a']);
    await wait(7_900);
    expect(messages()).toEqual(['Closed Title a']);
    await wait(200);
    expect(messages()).toEqual([]);

    await close('b');
    await ctrlZ();
    expect(undone(host)).toEqual([{ type: 'undo' }]);
    expect(tiles()).toContain('b');
    expect(tiles()).not.toContain('a');
    expect(messages()).toEqual([]); // there is nothing to undo any more
    await ctrlZ();
    expect(tiles()).toContain('a');
    await ctrlZ();
    expect(undone(host)).toHaveLength(2); // nothing left

    const entry = (i: number): UndoEntry => ({ id: `e${i}`, at: 1000 - i, label: `Closed ${i}`, kind: 'tabs', tabs: [], groups: [], widgets: [] });
    act(() => host.change((next) => { next.undo = Array.from({ length: 50 }, (_, i) => entry(i)); }));
    expect(messages()).toEqual([]); // closed elsewhere
    fireEvent.click(screen.getByRole('button', { name: 'Recently closed' }));
    const rows = within(screen.getByRole('dialog', { name: 'Recently closed' })).getAllByRole('listitem');
    expect(rows).toHaveLength(50);
    expect(rows[0]!.textContent).toContain('Closed 0');
    expect(rows[49]!.textContent).toContain('Closed 49');
  });

  it('its button undoes that very close; several stand together, three at most', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled());
    for (const id of ['a', 'b', 'c', 'd']) await close(id);
    expect(messages()).toEqual(['Closed Title b', 'Closed Title c', 'Closed Title d']);
    const entryId = host.getState().undo[1]!.id;
    fireEvent.click(undoButton(toasts()[1]!));
    await settled();
    expect(undone(host)).toEqual([{ type: 'undo', entryId }]);
    expect(tiles()).toContain('c');
    expect(messages()).toEqual(['Closed Title b', 'Closed Title d']);
  });

  it('two closes that are called the same have a toast each', async () => {
    const s = filled();
    s.tabs.a!.title = s.tabs.b!.title = 'Same';
    renderApp(s);
    await close('a');
    await close('b');
    expect(messages()).toEqual(['Closed Same', 'Closed Same']);
  });

  it('waits while it is hovered or focused, and takes no focus', async () => {
    vi.useFakeTimers();
    renderApp(filled());
    act(() => tile('b').focus());
    await close('a');
    expect(document.activeElement).toBe(tile('b'));
    await wait(5_000);
    fireEvent.mouseEnter(toasts()[0]!);
    await wait(60_000);
    expect(messages()).toHaveLength(1);
    fireEvent.mouseLeave(toasts()[0]!);
    await wait(2_000);
    act(() => undoButton(toasts()[0]!).focus());
    await wait(60_000);
    act(() => tile('b').focus());
    await wait(900);
    expect(messages()).toHaveLength(1);
    await wait(200);
    expect(messages()).toHaveLength(0);
  });

  it('comes with deleting a group or a workspace too, and says how many tabs were closed', async () => {
    const { host, user } = renderApp(filled());
    fireEvent.click(tile('a'), { ctrlKey: true });
    fireEvent.click(tile('b'), { ctrlKey: true });
    fireEvent.click(tile('c'), { ctrlKey: true });
    fireEvent.keyDown(tile('a'), { key: 'Delete' });
    await settled();
    expect(messages()).toEqual(['Closed 3 tabs']);
    await user.click(screen.getByRole('button', { name: 'Options of Work' }));
    await user.click(item('Delete group'));
    await user.click(screen.getByRole('button', { name: 'Dissolve' }));
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Side' }));
    await user.click(item('Delete workspace'));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(messages()).toEqual(['Closed 3 tabs', 'Deleted group Work', 'Deleted workspace Side']);
    await user.click(undoButton(toasts()[2]!));
    await user.click(undoButton(toasts()[1]!));
    await user.click(undoButton(toasts()[0]!));
    expect(screen.getByRole('button', { name: 'Side' })).toBeTruthy();
    expect(tiles()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(host.getState().undo).toEqual([]);
  });

  it('comes once the state has the close, however late, and not for a close that was refused', async () => {
    const { host, change } = renderApp(filled(), (h) => { h.dispatch = async () => ({ notices: [] }); });
    await close('a');
    expect(messages()).toEqual([]);
    const other: UndoEntry = { id: 'o', at: 1, label: 'Closed other', kind: 'tabs', tabs: [], groups: [], widgets: [] };
    change((s) => { s.undo.unshift(other); }); // of a tab closed in Chrome
    expect(messages()).toEqual([]);
    change((s) => {
      s.undo.unshift({ ...other, id: 'm', label: 'Closed mine', tabs: [{ tab: s.tabs.a!, index: 0 }] });
    });
    expect(messages()).toEqual(['Closed mine']);
    host.dispatch = async () => ({ notices: [], refused: true });
    await close('b');
    expect(messages()).toEqual(['Closed mine']);
  });

  it('ten notices of other kinds do not push it away', async () => {
    const { host } = renderApp(filled());
    await close('a');
    act(() => { for (let i = 0; i < 10; i++) host.notify(`Notice ${i}`); });
    expect(messages()).toEqual(['Closed Title a', ...[5, 6, 7, 8, 9].map((i) => `Notice ${i}`)]);
  });
});

describe('Ctrl+Z', () => {
  it('is left to fields, menus, dialogs, the palette and drags', async () => {
    const { host, user } = renderApp(filled());
    await close('a');
    await user.click(screen.getByRole('button', { name: 'Open a page in Work' }));
    await ctrlZ(document.activeElement!);
    await user.keyboard('{Escape}');
    for (const init of [{ shiftKey: true }, { altKey: true }, { repeat: true }, { ctrlKey: false }]) await ctrlZ(document.body, init);
    fireEvent.contextMenu(tile('b'));
    expect(menuItems()).toContain('Close');
    await ctrlZ();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Options of Work' }));
    await user.click(item('Delete group'));
    await ctrlZ();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await ctrlZ();
    await user.keyboard('{Escape}');
    await pick(tile('b'));
    await moveTo(null);
    await ctrlZ();
    await release();
    expect(undone(host)).toEqual([]);
    await ctrlZ();
    expect(undone(host)).toEqual([{ type: 'undo' }]);
  });
});

describe('Recently closed', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Recently closed' }));
  const list = () => screen.queryByRole('dialog', { name: 'Recently closed' });
  const restores = () => within(list()!).queryAllByRole('button').map((b) => b.getAttribute('aria-label'));

  it('lists what can be brought back, newest first, and restores it', async () => {
    const { host, user } = renderApp(filled());
    for (const id of ['a', 'b', 'c']) await close(id);
    open();
    expect(restores()).toEqual(['Restore: Closed Title c', 'Restore: Closed Title b', 'Restore: Closed Title a']);
    const entryId = host.getState().undo[1]!.id;
    await user.click(screen.getByRole('button', { name: 'Restore: Closed Title b' }));
    expect(undone(host)).toEqual([{ type: 'undo', entryId }]);
    expect(restores()).toEqual(['Restore: Closed Title c', 'Restore: Closed Title a']);
    expect(list()!.contains(document.activeElement)).toBe(true); // also after its row has gone
  });

  it('says so when there is nothing, and how long ago the rest was', () => {
    vi.useFakeTimers({ now: 10 * 86_400_000 });
    const { change } = renderApp(filled());
    open();
    expect(list()!.textContent).toContain('Nothing closed yet');
    const ago = [0, 5 * 60_000, 3 * 3_600_000, 2 * 86_400_000];
    change((s) => {
      s.undo = ago.map((ms, i) => ({ id: `e${i}`, at: Date.now() - ms, label: `L${i}`, kind: 'tabs', tabs: [], groups: [], widgets: [] }));
    });
    expect(within(list()!).getAllByRole('listitem').map((r) => r.textContent)).toEqual(
      ['L0Just now', 'L15 min ago', 'L23 h ago', 'L32 d ago'].map((t) => expect.stringContaining(t)),
    );
  });

  it('Escape closes it before it clears the selection, and gives the focus back; so does a click beside it', async () => {
    const { user } = renderApp(filled());
    await close('e');
    fireEvent.click(tile('a'), { ctrlKey: true });
    const button = screen.getByRole('button', { name: 'Recently closed' });
    await user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(list()!.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(document.querySelectorAll('[data-selected]')).toHaveLength(1);
    await user.click(button);
    fireEvent.pointerDown(document.body);
    expect(list()).toBeNull();
    await user.click(button);
    await user.click(button);
    expect(list()).toBeNull();
  });

  it('Ctrl+K takes its place', async () => {
    const { user } = renderApp(filled());
    await user.click(screen.getByRole('button', { name: 'Recently closed' }));
    fireEvent.keyDown(document.activeElement!, { key: 'k', ctrlKey: true });
    expect(list()).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeTruthy();
  });

  it('renders no tile', async () => {
    const { host, user } = renderApp(filled());
    host.faviconUrl.mockClear();
    await user.click(screen.getByRole('button', { name: 'Recently closed' }));
    expect(host.faviconUrl).not.toHaveBeenCalled();
  });
});
