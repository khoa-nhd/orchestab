import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppState } from '../../src/core/types';
import { addGroup, addLinks, addTab, addWorkspace, baseState } from './fakeHost';
import { moveTo, pick, release, settleDrag } from './drag';
import { item, menuItems, panel, renderApp, tile } from './render';

function filled(): AppState {
  const s = baseState();
  addGroup(s, 'g1', { title: 'Reading' });
  addTab(s, 'g1', 'a', { title: 'Cats one', lastActiveAt: 3 });
  addTab(s, 'g1', 'b', { title: 'Cats two', lastActiveAt: 2 });
  addTab(s, 'g1', 'c', { title: 'Dogs', lastActiveAt: 1 });
  addWorkspace(s, 'w2', 'Side');
  return s;
}

const palette = () => screen.queryByRole('dialog', { name: 'Search' });
const input = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Search' });
const options = () => screen.getAllByRole('option').map((o) => o.querySelector('.palette-title')!.textContent);
const active = () => screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true')
  .map((o) => o.querySelector('.palette-title')!.textContent);
const option = (title: string) => screen.getAllByRole('option').find((o) => o.querySelector('.palette-title')!.textContent === title)!;
const ctrlK = (on: Element = document.activeElement ?? document.body, init: KeyboardEventInit = {}) => (
  fireEvent.keyDown(on, { key: 'k', code: 'KeyK', ctrlKey: true, ...init })
);
const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
const key = (name: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement!, { key: name, ...init });

afterEach(settleDrag);

describe('the palette', () => {
  it('Ctrl+K opens, arrows move, Enter runs, Escape closes and returns focus', async () => {
    const { host, user } = renderApp(filled());
    act(() => tile('c').focus());
    expect(ctrlK()).toBe(false); // Chrome's own Ctrl+K does not happen
    expect(palette()).not.toBeNull();
    expect(document.activeElement).toBe(input());
    await user.keyboard('cats');
    expect(options()).toEqual(['Cats one', 'Cats two', 'Search Google for “cats”']);
    expect(active()).toEqual(['Cats one']);
    expect(input().getAttribute('aria-activedescendant')).toBe(option('Cats one').id);
    key('ArrowDown');
    expect(active()).toEqual(['Cats two']);
    expect(input().getAttribute('aria-activedescendant')).toBe(option('Cats two').id);
    key('ArrowDown');
    key('ArrowDown'); // around
    key('ArrowUp');
    key('ArrowUp');
    expect(active()).toEqual(['Cats two']);
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'b' }]);
    expect(palette()).toBeNull();
    expect(document.activeElement).toBe(tile('c'));

    ctrlK();
    expect(input().value).toBe('');
    await user.keyboard('{Escape}');
    expect(palette()).toBeNull();
    expect(document.activeElement).toBe(tile('c'));
    expect(host.sent).toHaveLength(1);
    ctrlK();
    ctrlK();
    expect(palette()).toBeNull();
  });

  it('a held Enter does not run the marked result', () => {
    const { host } = renderApp(filled());
    ctrlK();
    type('cats');
    key('Enter', { repeat: true });
    expect(host.sent).toEqual([]);
    expect(palette()).not.toBeNull();
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'a' }]);
  });

  it('a click runs, the pointer marks, and Shift+Enter or an input method do nothing', async () => {
    const { host, user } = renderApp(filled());
    await user.click(screen.getByRole('button', { name: 'Search' }));
    type('cats');
    key('Enter', { shiftKey: true });
    key('Enter', { isComposing: true });
    expect(host.sent).toEqual([]);
    expect(palette()).not.toBeNull();
    fireEvent.pointerMove(option('Cats two'));
    expect(active()).toEqual(['Cats two']);
    expect(fireEvent.mouseDown(option('Cats two'))).toBe(false); // the field keeps the focus
    await user.click(option('Search Google for “cats”'));
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://www.google.com/search?q=cats' }]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search' }));
  });

  it('keeps the focus, and goes away with a click beside it', async () => {
    const { user } = renderApp(filled());
    ctrlK();
    await user.tab();
    expect(document.activeElement).toBe(input());
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(input());
    fireEvent.mouseDown(palette()!);
    expect(palette()).not.toBeNull();
    fireEvent.mouseDown(palette()!.parentElement!);
    expect(palette()).toBeNull();
  });

  it('a new query starts at the top; what is marked stays so when the state changes', () => {
    const { change } = renderApp(filled());
    ctrlK();
    type('cats');
    key('ArrowDown');
    change((s) => { s.tabs.b!.lastActiveAt = 99; }); // now the first
    expect(options()[0]).toBe('Cats two');
    expect(active()).toEqual(['Cats two']);
    type('cat');
    expect(active()).toEqual(['Cats two']); // the first
    key('ArrowDown');
    expect(active()).toEqual(['Cats one']);
    change((s) => {
      delete s.tabs.a;
      s.groups.g1!.tabIds = ['b', 'c'];
    });
    expect(active()).toEqual(['Cats two']);
  });

  it('opens from text fields too, but not over a dialog, a menu or a drag, or while the key is held', async () => {
    const { user } = renderApp(filled());
    await user.click(screen.getByRole('button', { name: 'New workspace' }));
    expect(ctrlK(screen.getByRole('textbox', { name: 'New workspace name' }))).toBe(false);
    expect(palette()).not.toBeNull();
    await user.keyboard('{Escape}');
    for (const init of [{ shiftKey: true }, { altKey: true }, { ctrlKey: false }, { repeat: true }]) {
      ctrlK(document.body, init);
      expect(palette()).toBeNull();
    }
    fireEvent.contextMenu(tile('a'));
    ctrlK();
    expect(palette()).toBeNull();
    expect(menuItems()).toContain('Close');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Options of Reading' }));
    await user.click(item('Delete group'));
    ctrlK();
    expect(palette()).toBeNull();
    await user.keyboard('{Escape}');
    await pick(tile('a'));
    await moveTo(panel('Ungrouped'));
    ctrlK();
    expect(palette()).toBeNull();
    await release();
  });

  it('Escape closes the palette before it clears the selection', async () => {
    const { user } = renderApp(filled());
    fireEvent.click(tile('a'), { ctrlKey: true });
    const selected = () => document.querySelectorAll('[data-selected]').length;
    ctrlK();
    await user.keyboard('{Escape}');
    expect(selected()).toBe(1);
    await user.keyboard('{Escape}');
    expect(selected()).toBe(0);
  });
});

describe('what it does', () => {
  it('lists recent tabs and commands first, and what the host cannot do is left out', async () => {
    const { user } = renderApp(filled());
    ctrlK();
    expect(options()).toEqual([
      'Cats one', 'Cats two', 'Dogs', 'Settings', 'Toggle Frequent', 'New group', 'New workspace', 'Collapse all',
      'Sleep all tabs of this workspace', 'Move this workspace to Inactive', 'Switch to Side', 'Search Google',
    ]);
    expect(within(palette()!).getByText('Recent')).toBeTruthy();
    expect(within(palette()!).getByText('Commands')).toBeTruthy();
    await user.keyboard('{Escape}');
  });

  it('moving this workspace to Inactive says how many tabs went', async () => {
    const s = filled();
    addTab(s, 'u1', 'g', { title: 'Ghost', status: 'ghost', chromeTabId: undefined, windowId: undefined });
    addTab(s, 'u1', 'z', { title: 'Parked', status: 'inactive', chromeTabId: undefined, windowId: undefined });
    s.groups.u1!.tabIds = ['g'];
    s.workspaces.w1!.inactiveTabIds = ['z'];
    const { host } = renderApp(s);
    ctrlK();
    type('Move this workspace');
    key('Enter');
    await act(async () => {});
    expect(host.sent).toEqual([{ type: 'stashWorkspace', id: 'w1' }]);
    expect([...document.querySelectorAll('.toasts [data-toast] span')].map((t) => t.textContent)).toEqual(['Moved 4 tabs to Inactive']);
  });

  it('without sleep there is no command for it', () => {
    renderApp(filled(), (h) => { h.capabilities = { ...h.capabilities, sleep: false }; });
    ctrlK();
    expect(options()).not.toContain('Sleep all tabs of this workspace');
  });

  it('an Inactive entry opens, a link opens its address', () => {
    const s = filled();
    addTab(s, 'u1', 'z', { title: 'Parked', status: 'inactive', chromeTabId: undefined, windowId: undefined });
    s.groups.u1!.tabIds = [];
    s.workspaces.w1!.inactiveTabIds = ['z'];
    addLinks(s, 'l', ['x']);
    const { host } = renderApp(s);
    ctrlK();
    type('park');
    key('Enter');
    ctrlK();
    type('link x');
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'z' }, { type: 'openUrl', url: 'https://x.example.com/' }]);
    expect(host.getState().workspaces.w1!.inactiveTabIds).toEqual([]);
  });

  it('runs the commands of the page', async () => {
    const { host, user } = renderApp(filled());
    const run = async (title: string) => {
      ctrlK();
      await user.click(option(title));
      expect(palette()).toBeNull();
    };
    await run('Settings');
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-expanded')).toBe('true');
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
    const frequent = () => screen.getByRole('button', { name: 'Frequent' }).getAttribute('aria-expanded');
    await run('Toggle Frequent');
    expect(frequent()).toBe('true');
    await run('Toggle Frequent');
    expect(frequent()).toBe('false');
    await run('New workspace');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'New workspace name' }));
    await user.keyboard('{Escape}');
    await run('New group');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Group name' }));
    await user.keyboard('{Escape}');
    host.sent.length = 0;
    await run('Collapse all');
    await run('Expand all');
    await run('Switch to Side');
    expect(host.sent).toEqual([
      { type: 'setAllCollapsed', workspaceId: 'w1', board: 'tabs', collapsed: true },
      { type: 'setAllCollapsed', workspaceId: 'w1', board: 'tabs', collapsed: false },
      { type: 'selectWorkspace', id: 'w2' },
    ]);
  });

  it('renders no tile of the board, opening, typing and closing', () => {
    const { host } = renderApp(filled());
    ctrlK();
    host.faviconUrl.mockClear();
    type('nothing like it');
    key('Escape');
    expect(host.faviconUrl).not.toHaveBeenCalled();
  });
});
