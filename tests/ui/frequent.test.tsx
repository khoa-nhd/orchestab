import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addGroup, addLinks, addNote, addTab, addTodo, addWorkspace, baseState } from './fakeHost';
import { inPanel, item, menuItems, panel, renderApp, tile } from './render';

const toggle = () => screen.getByRole('button', { name: 'Frequent' });
const region = () => document.getElementById('frequent')!;
const isOpen = () => !region().hasAttribute('inert') && toggle().getAttribute('aria-expanded') === 'true';
const links = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-link-id]')];
const linkIds = () => links().map((b) => b.dataset.linkId);
const press = (key: string, init: object = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });

afterEach(() => { vi.useRealTimers(); });

function filled() {
  const s = baseState();
  addTab(s, 'u1', 't1');
  addLinks(s, 'Daily', ['one', 'two']);
  addNote(s, 'Ideas', 'Remember', { column: 1 });
  return s;
}

describe('opening and closing', () => {
  it('Frequent is closed on mount even after it was open before unmount', async () => {
    const first = renderApp(filled());
    expect(isOpen()).toBe(false);
    await first.user.click(toggle());
    expect(isOpen()).toBe(true);
    first.unmount();
    renderApp(filled());
    expect(isOpen()).toBe(false);
    expect(region().hasAttribute('inert')).toBe(true);
    expect(links()).toEqual([]);
  });

  it('toggle button and the F key (outside text fields) open it; its region has no overflow scrolling and sits before the tab board in the DOM', async () => {
    const s = filled();
    addNote(s, 'Scratch', '', { board: 'tabs', column: 1 });
    const { user } = renderApp(s);
    const board = document.querySelector('[data-board="tabs"]')!;
    expect(region().compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('main')!.contains(region())).toBe(true);
    await user.click(toggle());
    expect(isOpen()).toBe(true);
    expect(screen.getByRole('region', { name: 'Frequent' })).toBe(region());
    await user.click(toggle());
    expect(isOpen()).toBe(false);
    act(() => (document.activeElement as HTMLElement).blur());
    press('f');
    expect(isOpen()).toBe(true);
    press('F'); // with Caps Lock
    expect(isOpen()).toBe(false);
    act(() => screen.getByRole('textbox', { name: 'Scratch' }).focus());
    press('f');
    expect(isOpen()).toBe(false);
    const css = readFileSync('src/ui/widgets.css', 'utf8');
    const rules = css.match(/[^{}]*\.frequent[^{}]*\{[^}]*\}/g)!;
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule).not.toMatch(/max-height|overflow[^:]*:\s*(auto|scroll)/);
      if (/overflow[^:]*:\s*(hidden|clip)/.test(rule)) expect(rule).toContain('.frequent:not([data-settled])');
    }
    expect(css).toMatch(/grid-template-rows: 0fr/);
    expect(css).toMatch(/grid-template-rows: 1fr/);
  });

  it('what it holds leaves the page once it has closed', async () => {
    const { user } = renderApp(filled());
    await user.click(toggle());
    expect(region().hasAttribute('data-settled')).toBe(false);
    await waitFor(() => expect(region().hasAttribute('data-settled')).toBe(true));
    fireEvent.click(toggle());
    expect(region().hasAttribute('data-settled')).toBe(false);
    expect(linkIds()).toEqual(['one', 'two']); // still sliding away
    await waitFor(() => expect(links()).toEqual([]));
    expect(region().hasAttribute('data-settled')).toBe(true);
  });

  it('the F key does nothing with modifiers, held down, in an input method, in fields, menus and dialogs', async () => {
    const s = filled();
    addGroup(s, 'g1');
    addTab(s, 'g1', 't2');
    const { user } = renderApp(s);
    for (const init of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }]) {
      press('f', init);
      expect(isOpen()).toBe(false);
    }
    fireEvent.contextMenu(tile('t1'));
    press('f');
    expect(isOpen()).toBe(false);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Open a page in Ungrouped' }));
    press('f');
    expect(isOpen()).toBe(false);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Options of g1' }));
    await user.click(item('Delete group'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    press('f');
    expect(isOpen()).toBe(false);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Search' })); // the palette
    press('f');
    expect(isOpen()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Search' }));
    press('f');
    expect(isOpen()).toBe(true);
  });

  it('opening does not move the focus; closing with the focus inside gives it to the button', async () => {
    const { user } = renderApp(filled());
    act(() => tile('t1').focus());
    press('f');
    expect(document.activeElement).toBe(tile('t1'));
    press('f');
    expect(document.activeElement).toBe(tile('t1'));
    press('f');
    act(() => links()[0]!.focus());
    press('f');
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(toggle());
    await user.click(toggle());
    expect(isOpen()).toBe(true);
  });

  it('opening and closing renders no tile', async () => {
    const { host, user } = renderApp(filled());
    host.faviconUrl.mockClear(); // called once for every tile that renders
    await user.click(toggle());
    await user.click(toggle());
    expect(host.faviconUrl.mock.calls.map(([url]) => url).filter((url) => url.includes('t1'))).toEqual([]);
  });
});

describe('its contents', () => {
  it('shows each workspace its own widgets', async () => {
    const s = filled();
    addWorkspace(s, 'w2', 'Side');
    addLinks(s, 'Other', ['three'], { workspaceId: 'w2' });
    const { user } = renderApp(s);
    await user.click(toggle());
    expect(linkIds()).toEqual(['one', 'two']);
    expect(panel('Ideas')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Side' }));
    expect(isOpen()).toBe(true); // as it was
    expect(linkIds()).toEqual(['three']);
    expect(screen.queryByRole('heading', { name: 'Ideas' })).toBeNull();
    await user.click(toggle());
    await user.click(screen.getByRole('button', { name: 'Main' }));
    expect(isOpen()).toBe(false);
  });

  it('clicking a link dispatches openUrl every time, never openTab', async () => {
    const s = filled();
    addTab(s, 'u1', 'same', { url: 'https://one.example.com/' }); // open already
    const { host, user } = renderApp(s);
    await user.click(toggle());
    const one = { type: 'openUrl', url: 'https://one.example.com/' }; // no group: it goes to Ungrouped
    await user.click(links()[0]!);
    await user.click(links()[0]!);
    fireEvent(links()[0]!, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    fireEvent(links()[0]!, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    fireEvent.click(links()[0]!, { ctrlKey: true });
    expect(host.sent).toEqual([one, one, one, one]);
  });

  it('is added to: links, notes and to-dos in Frequent, only notes and to-dos on the tab board', async () => {
    const { host, user } = renderApp(baseState());
    await user.click(toggle());
    expect(screen.getByText(/Keep links, notes and to-dos/)).toBeTruthy();
    for (const kind of ['Links', 'Note', 'To-do']) {
      await user.click(screen.getByRole('button', { name: 'Add to Frequent' }));
      expect(menuItems()).toEqual(['Links', 'Note', 'To-do']);
      await user.click(item(kind));
    }
    expect(screen.getByRole('button', { name: 'Add to the tab board' }).textContent).toBe('Add');
    await user.click(screen.getByRole('button', { name: 'Add to the tab board' }));
    expect(menuItems()).toEqual(['Note', 'To-do']);
    await user.click(item('Note'));
    await user.click(screen.getByRole('button', { name: 'Add to the tab board' }));
    await user.click(item('To-do'));
    expect(host.sent).toEqual([
      { type: 'createWidget', workspaceId: 'w1', board: 'frequent', kind: 'links' },
      { type: 'createWidget', workspaceId: 'w1', board: 'frequent', kind: 'note' },
      { type: 'createWidget', workspaceId: 'w1', board: 'frequent', kind: 'todo' },
      { type: 'createWidget', workspaceId: 'w1', board: 'tabs', kind: 'note' },
      { type: 'createWidget', workspaceId: 'w1', board: 'tabs', kind: 'todo' },
    ]);
    const headings = (root: Element) => within(root as HTMLElement).getAllByRole('heading').map((h) => h.textContent);
    expect(headings(region())).toEqual(['Links', 'Note', 'To-do']);
    expect(headings(document.querySelector('[data-board="tabs"]')!).sort()).toEqual(['Note', 'To-do', 'Ungrouped']);
    expect(screen.queryByText(/Keep links, notes and to-dos/)).toBeNull();
  });

  it('a change of one widget, or of a tab, renders no link elsewhere', async () => {
    const { host, user, change } = renderApp(filled());
    await user.click(toggle());
    host.faviconUrl.mockClear();
    change((s) => { s.tabs.t1!.title = 'Other'; });
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'More' }); });
    expect(host.faviconUrl.mock.calls.map(([url]) => url)).toEqual(['https://t1.example.com/']);
    change((s) => { const w = s.widgets.Daily!; if (w.kind === 'links') w.links[1]!.title = 'New'; });
    expect(host.faviconUrl.mock.calls.map(([url]) => url).slice(1)).toEqual(['https://two.example.com/']);
  });
});

describe('importing bookmarks', () => {
  const NETSCAPE = '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n';
  const upload = async (file: File) => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
  };
  const fileOf = (text: string, { size, read = async () => text }: { size?: number; read?: () => Promise<string> } = {}) => {
    const file = new File([text], 'bookmarks.html', { type: 'text/html' });
    if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
    file.text = read;
    return file;
  };

  it('makes a links widget of every folder', async () => {
    const { host, user } = renderApp(baseState());
    await user.click(toggle());
    expect(screen.getByRole('button', { name: 'Import bookmarks' })).toBeTruthy();
    await upload(fileOf(`${NETSCAPE}<DT><A HREF="https://a.test/">Á</A><DT><A HREF="javascript:alert(1)">bad</A><DT><H3>Dev</H3><DL><p><DT><A HREF="https://b.test/">B</A></DL><p></DL><p>`));
    expect(host.sent).toEqual([{
      type: 'importBookmarks', workspaceId: 'w1',
      folders: [
        { title: 'Bookmarks', links: [{ url: 'https://a.test/', title: 'Á' }] }, { title: 'Dev', links: [{ url: 'https://b.test/', title: 'B' }] },
      ],
    }]);
    expect(inPanel('Dev').getByRole('button', { name: 'B' })).toBeTruthy();
  });

  it.each([
    ['has none', fileOf('<!doctype html><a href="https://x.test/">x</a>')],
    ['is too large', fileOf(`${NETSCAPE}<DT><A HREF="https://a.test/">A</A></DL>`, { size: 11 * 1024 * 1024 })],
    ['cannot be read', fileOf('', { read: async () => { throw new Error('gone'); } })],
  ])('says so when a file %s, and changes nothing', async (_what, file) => { // Review Focus 3
    const { host, user } = renderApp(filled());
    await user.click(toggle());
    await upload(file);
    expect(screen.getByText('That file has no bookmarks')).toBeTruthy();
    expect(host.sent).toEqual([]);
  });
});

describe('deleting', () => {
  it('a workspace that holds only widgets asks first, and says what it holds', async () => {
    const s = baseState();
    addWorkspace(s, 'w2', 'Side');
    addNote(s, 'Ideas', '', { workspaceId: 'w2' });
    addTodo(s, 'Todo', [], { workspaceId: 'w2', board: 'tabs' });
    const { host, user } = renderApp(s);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Side' }));
    await user.click(item('Delete workspace'));
    expect(screen.getByRole('dialog').textContent).toContain('2 widgets');
    expect(host.sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Dissolve' }));
    expect(host.sent).toEqual([{ type: 'deleteWorkspace', id: 'w2', mode: 'dissolve' }]);
  });

  it('a widget with something in it asks first, an empty one does not', async () => {
    const s = baseState();
    addNote(s, 'Blank', '  ');
    addTodo(s, 'Nothing', []);
    addLinks(s, 'None', []);
    addNote(s, 'Ideas', 'text', { column: 1 });
    addTodo(s, 'Chores', ['Dishes'], { column: 1 });
    addLinks(s, 'Daily', ['one'], { column: 1 });
    const { host, user } = renderApp(s);
    await user.click(toggle());
    const remove = async (title: string) => {
      await user.click(inPanel(title).getByRole('button', { name: `Options of ${title}` }));
      await user.click(item('Delete'));
    };
    for (const id of ['Blank', 'Nothing', 'None']) {
      await remove(id);
      expect(host.sent.pop()).toEqual({ type: 'deleteWidget', id });
    }
    for (const id of ['Ideas', 'Chores', 'Daily']) {
      await remove(id);
      expect(screen.getByRole('dialog').textContent).toContain(`Delete “${id}”?`);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(host.sent).toEqual([]);
    }
    await remove('Daily');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(host.sent).toEqual([{ type: 'deleteWidget', id: 'Daily' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
