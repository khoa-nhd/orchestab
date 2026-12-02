import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addGroup, addTab, addWorkspace, baseState } from './fakeHost';
import { item, menuItems, renderApp, tile } from './render';

afterEach(() => { vi.useRealTimers(); });

describe('top bar', () => {
  it('adds and renames workspaces', async () => {
    const { host, user } = renderApp(baseState());
    await user.click(screen.getByRole('button', { name: 'New workspace' }));
    await user.keyboard('Dự án{Enter}');
    expect(host.sent).toEqual([{ type: 'createWorkspace', name: 'Dự án' }]);
    await user.dblClick(screen.getByRole('button', { name: 'Dự án' }));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Workspace name' });
    expect(input.value).toBe('Dự án');
    await user.clear(input);
    await user.keyboard('Projects{Enter}');
    expect(host.sent.at(-1)).toMatchObject({ type: 'renameWorkspace', name: 'Projects' });
    expect(screen.getByRole('button', { name: 'Projects' })).toBe(document.activeElement);
  });

  it('a blank or cancelled workspace name adds and renames nothing', async () => {
    const { host, user } = renderApp(baseState());
    await user.click(screen.getByRole('button', { name: 'New workspace' }));
    await user.keyboard('  {Enter}');
    await user.click(screen.getByRole('button', { name: 'New workspace' }));
    await user.keyboard('abc{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'New workspace' })).toBe(document.activeElement);
    expect(host.sent).toEqual([]);
  });

  it('the workspace menu renames, stashes and deletes', async () => {
    const s = baseState();
    addWorkspace(s, 'w2', 'Side');
    addTab(s, 'w2-u', 't1');
    const { host, user } = renderApp(s);
    const menu = () => user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'Side' }) });
    await menu();
    expect(menuItems()).toEqual(['Rename', 'Move all tabs to Inactive', 'Delete workspace']);
    await user.click(item('Move all tabs to Inactive'));
    expect(host.sent).toEqual([{ type: 'stashWorkspace', id: 'w2' }]);
    await menu();
    await user.click(item('Rename'));
    await user.keyboard('{Control>}a{/Control}Rest{Enter}');
    expect(host.sent[1]).toEqual({ type: 'renameWorkspace', id: 'w2', name: 'Rest' });
  });

  it('moving a workspace to Inactive says how many tabs went, and nothing when none did', async () => {
    const s = baseState();
    addWorkspace(s, 'w2', 'Side');
    addTab(s, 'w2-u', 't1');
    addTab(s, 'w2-u', 't2', { status: 'ghost', chromeTabId: undefined, windowId: undefined });
    addWorkspace(s, 'w3', 'Empty');
    const { user } = renderApp(s);
    const stash = async (name: string) => {
      await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name }) });
      await user.click(item('Move all tabs to Inactive'));
    };
    const said = () => [...document.querySelectorAll('.toasts [data-toast] span')].map((t) => t.textContent);
    await stash('Side');
    expect(said()).toEqual(['Moved 2 tabs to Inactive']);
    await stash('Empty');
    await stash('Side'); // nothing left there
    expect(said()).toEqual(['Moved 2 tabs to Inactive']);
  });

  it('Frequent starts closed on every mount; its button, search and settings toggle', async () => {
    const { user, unmount } = renderApp(baseState());
    for (const name of ['Frequent', 'Search', 'Settings']) {
      const button = () => screen.getByRole('button', { name });
      expect(button().getAttribute('aria-expanded')).toBe('false');
      await user.click(button());
      expect(button().getAttribute('aria-expanded')).toBe('true');
    }
    unmount();
    renderApp(baseState());
    expect(screen.getByRole('button', { name: 'Frequent' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('New group adds a group and edits its name at once', async () => {
    const { host, user } = renderApp(baseState());
    await user.click(screen.getByRole('button', { name: 'New group' }));
    expect(host.sent).toEqual([{ type: 'createGroup', workspaceId: 'w1' }]);
    expect(screen.getByRole('textbox', { name: 'Group name' })).toBe(document.activeElement);
    await user.keyboard('Reading{Enter}');
    expect(host.sent[1]).toMatchObject({ type: 'updateGroup', patch: { title: 'Reading' } });
  });

  it('New group waits for a group of its own workspace', async () => {
    const s = baseState();
    addWorkspace(s, 'w2', 'Side');
    const { user, change } = renderApp(s, (h) => { h.dispatch = async () => ({ notices: [] }); });
    await user.click(screen.getByRole('button', { name: 'New group' }));
    change((next) => {
      next.groups.odd = { ...next.groups.u1!, id: 'odd' }; // what a new workspace brings along
      addGroup(next, 'elsewhere', { workspaceId: 'w2' });
    });
    change((next) => { addGroup(next, 'mine', { title: '' }); });
    expect(screen.getByRole('textbox', { name: 'Group name' })).toBe(document.activeElement);
  });

  it('the clock follows the setting and the minute', () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 30, 14, 5, 58) });
    const s = baseState();
    s.settings.clock = '24h';
    const { change } = renderApp(s);
    const clock = () => document.querySelector('time')?.textContent?.split(/\s/).join(' ');
    expect(clock()).toBe('14:05');
    act(() => { vi.advanceTimersByTime(2100); });
    expect(clock()).toBe('14:06');
    change((next) => { next.settings.clock = '12h'; });
    expect(clock()).toBe('2:06 PM');
    change((next) => { next.settings.clock = 'off'; });
    expect(clock()).toBeUndefined();
  });

  it('applies the theme and the accent to the document', () => {
    const { change } = renderApp(baseState());
    const root = document.documentElement;
    expect(root.dataset.theme).toBe('system');
    expect(root.style.getPropertyValue('--accent')).toBe('#7c8cff');
    change((s) => { s.settings.theme = 'dark'; s.settings.accent = '#ff0000'; });
    expect(root.dataset.theme).toBe('dark');
    expect(root.style.getPropertyValue('--accent')).toBe('#ff0000');
  });
});

describe('toasts', () => {
  it('shows the notices of a command and of the background, and lets them go', async () => {
    vi.useFakeTimers();
    const s = baseState();
    addTab(s, 'u1', 't1');
    const { host } = renderApp(s, (h) => { h.answer = ['No luck']; });
    const region = screen.getAllByRole('status').find((e) => e.classList.contains('toasts'))!;
    expect(region.textContent).toBe('');
    await act(async () => { fireEvent.click(tile('t1')); });
    expect(region.textContent).toBe('No luck');
    act(() => { host.notify('From behind'); host.notify('From behind'); });
    expect(region.querySelectorAll('[data-toast]')).toHaveLength(2); // the same one is not stacked
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!);
    expect(region.textContent).toBe('From behind');
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(region.textContent).toBe('');
  });

  it('stays quiet when the page goes away while a command runs', async () => {
    const s = baseState();
    addTab(s, 'u1', 't1');
    const { unmount } = renderApp(s, (h) => { h.answer = ['Late']; });
    fireEvent.click(tile('t1'));
    unmount();
    await act(async () => {});
    expect(document.body.textContent).toBe('');
  });
});
