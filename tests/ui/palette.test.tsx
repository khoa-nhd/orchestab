import { act, createEvent, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Remote } from '../../src/core/suggest';
import type { AppState } from '../../src/core/types';
import { addGroup, addLinks, addTab, addWorkspace, baseState, type FakeHost } from './fakeHost';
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
    expect(active()).toEqual(['Search Google for “cats”']); // nothing completes: Enter searches
    expect(input().getAttribute('aria-activedescendant')).toBe(option('Search Google for “cats”').id);
    key('ArrowUp');
    expect(active()).toEqual(['Cats two']);
    expect(input().getAttribute('aria-activedescendant')).toBe(option('Cats two').id);
    key('ArrowUp');
    expect(active()).toEqual(['Cats one']);
    key('ArrowUp'); // around
    expect(active()).toEqual(['Search Google for “cats”']);
    key('ArrowDown'); // around again
    key('ArrowDown');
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
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://www.google.com/search?q=cats' }]);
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
    key('ArrowUp');
    expect(active()).toEqual(['Cats two']);
    change((s) => { s.tabs.b!.lastActiveAt = 99; }); // now the first
    expect(options()[0]).toBe('Cats two');
    expect(active()).toEqual(['Cats two']);
    type('cat');
    expect(active()).toEqual(['Search Google for “cat”']); // a new query starts on the search
    key('ArrowUp');
    expect(active()).toEqual(['Cats one']);
    change((s) => {
      delete s.tabs.a;
      s.groups.g1!.tabIds = ['b', 'c'];
    });
    expect(active()).toEqual(['Search Google for “cat”']); // the marked row is gone: back to the search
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
    key('ArrowDown'); // past the web row: no open tab is found strongly
    key('Enter');
    await act(async () => {});
    expect(host.sent).toEqual([{ type: 'stashWorkspace', id: 'w1' }]);
    expect([...document.querySelectorAll('.toasts [data-toast] span')].map((t) => t.textContent)).toEqual(['Moved 4 tabs to Inactive']);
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
    key('ArrowDown'); // past the web row: no open tab is found strongly
    key('Enter');
    ctrlK();
    type('link x');
    key('ArrowDown');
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

const GEMINI = 'https://gemini.google.com/app/1';
const page = (url: string, title: string) => ({ url, title, visitCount: 1, lastVisitTime: 1 });
const remote = (r: Partial<Remote>): Remote => ({ pages: [], searches: [], google: [], ...r });
let clock = 0;
/**
 * An edit of the field as the browser reports it, at `at` ms (the event's timeStamp). Without `at`, a second after the
 * last edit: well apart, as keys pressed by hand.
 */
const edit = (value: string, inputType = 'insertText', at = (clock += 1000)) => {
  clock = Math.max(clock, at);
  const event = createEvent.input(input(), { target: { value }, inputType });
  Object.defineProperty(event, 'timeStamp', { value: at });
  fireEvent(input(), event);
};
/** Typing pauses long enough for the host to be asked, and its answer is taken in. */
const pause = () => act(async () => { await vi.advanceTimersByTimeAsync(100); });
const selection = () => [input().selectionStart, input().selectionEnd];

/** Answers of the host, each kept until the test gives it. */
function deferred(host: FakeHost) {
  const pending = new Map<string, { resolve: (r: Remote) => void; signal: AbortSignal }>();
  host.suggest.mockImplementation((query, { signal }) => new Promise<Remote>((resolve) => { pending.set(query, { resolve, signal }); }));
  const answer = (query: string, r: Partial<Remote>) => act(async () => { pending.get(query)!.resolve(remote(r)); });
  return { pending, answer };
}

function withGemini(): AppState {
  const s = filled();
  addTab(s, 'g1', 'gem', { title: 'Gemini', url: GEMINI });
  return s;
}

describe('history, Google and inline completion', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('shows history and Google rows after typing pauses, in section order', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled(), (h) => h.suggest.mockResolvedValue(remote({
      pages: [page('https://example.org/news', 'News page')], searches: ['news today'], google: ['news now'],
    })));
    ctrlK();
    type('   ');
    await pause();
    expect(host.suggest).not.toHaveBeenCalled(); // nothing to ask for
    type('news');
    await act(async () => { await vi.advanceTimersByTimeAsync(99); });
    expect(host.suggest).not.toHaveBeenCalled();
    expect(options()).toEqual(['Search Google for “news”']);
    await pause();
    expect(host.suggest).toHaveBeenCalledTimes(1);
    expect(host.suggest).toHaveBeenCalledWith('news', { google: true, signal: expect.any(AbortSignal) });
    expect(options()).toEqual(['Search Google for “news”', 'news now', 'news today', 'News page']);
    expect(active()).toEqual(['Search Google for “news”']);
    key('ArrowDown');
    key('ArrowDown');
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://www.google.com/search?q=news%20today' }]);
  });

  it('drops late answers for older queries', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled());
    const { pending, answer } = deferred(host);
    ctrlK();
    edit('ge');
    await pause();
    edit('gem');
    expect(pending.get('ge')!.signal.aborted).toBe(true);
    await answer('ge', { google: ['ge old'] });
    expect(options()).toEqual(['Search Google for “gem”']);
    await pause();
    await answer('ge', { google: ['ge old'] });
    await answer('gem', { google: ['gemini'] });
    expect(options()).toEqual(['Search Google for “gem”', 'gemini']);
    expect(host.suggest.mock.calls.map(([query]) => query)).toEqual(['ge', 'gem']);
  });

  it('typing "ge" completes to gemini.google.com/app/1 with the rest selected; Enter switches to that tab', async () => {
    const { host, user } = renderApp(withGemini());
    ctrlK();
    await user.keyboard('g');
    expect(input().value).toBe('gemini.google.com/app/1');
    expect(selection()).toEqual([1, 23]);
    await user.keyboard('e'); // replaces the selection, and matches
    expect(input().value).toBe('gemini.google.com/app/1');
    expect(selection()).toEqual([2, 23]);
    expect(active()).toEqual(['Gemini']);
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'gem' }]);
  });

  it('Backspace removes only the completion; Enter then searches Google for "ge"', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled(), (h) => h.suggest.mockResolvedValue(remote({ pages: [page(GEMINI, 'Gemini')] })));
    ctrlK();
    edit('ge');
    await pause();
    expect(input().value).toBe('gemini.google.com/app/1');
    expect(selection()).toEqual([2, 23]);
    expect(active()).toEqual(['Gemini']);
    key('Backspace');
    edit('ge', 'deleteContentBackward'); // the selection went
    expect(input().value).toBe('ge');
    expect(active()).toEqual(['Search Google for “ge”']);
    await pause();
    expect(input().value).toBe('ge');
    expect(host.suggest).toHaveBeenCalledTimes(1);
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://www.google.com/search?q=ge' }]);
  });

  it('a late history answer completes only if the text is unchanged, the caret is at the end and the last key was not Backspace', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled());
    const { answer } = deferred(host);
    const late = async () => {
      await pause();
      await answer('ge', { pages: [page(GEMINI, 'Gemini')] });
    };
    ctrlK();
    edit('gex');
    edit('ge', 'deleteContentBackward');
    await late();
    expect(input().value).toBe('ge');
    key('Escape');

    ctrlK();
    edit('ge');
    input().setSelectionRange(1, 1); // the caret went back
    await late();
    expect(input().value).toBe('ge');
    key('Escape');

    ctrlK();
    edit('ge');
    key('ArrowDown'); // the mark was moved
    await late();
    expect(input().value).toBe('ge');
    key('Escape');

    ctrlK();
    edit('ge');
    await late();
    expect(input().value).toBe('gemini.google.com/app/1');
    expect(selection()).toEqual([2, 23]);
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openUrl', url: GEMINI }]);
  });

  it('no completion while composing', () => {
    const { host } = renderApp(withGemini());
    ctrlK();
    fireEvent.compositionStart(input());
    edit('ge', 'insertCompositionText');
    expect(input().value).toBe('ge');
    expect(selection()).toEqual([2, 2]);
    key('Enter');
    key('Enter', { isComposing: true });
    expect(host.sent).toEqual([]);
    expect(palette()).not.toBeNull();
    fireEvent.compositionEnd(input());
    expect(input().value).toBe('gemini.google.com/app/1');
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'gem' }]);
  });

  it('arrows off the completed row put the typed text back', async () => {
    const { user } = renderApp(withGemini());
    ctrlK();
    await user.keyboard('ge');
    expect(input().value).toBe('gemini.google.com/app/1');
    key('ArrowDown');
    expect(input().value).toBe('ge');
    expect(active()).toEqual(['Search Google for “ge”']);
    key('ArrowUp');
    expect(input().value).toBe('ge'); // not completed again
    expect(active()).toEqual(['Gemini']);
  });

  it('Backspace takes the completion, and Enter then searches Google', async () => {
    const { host, user } = renderApp(withGemini());
    ctrlK();
    await user.keyboard('ge');
    expect(input().value).toBe('gemini.google.com/app/1');
    await user.keyboard('{Backspace}');
    expect(input().value).toBe('ge');
    expect(active()).toEqual(['Search Google for “ge”']);
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://www.google.com/search?q=ge' }]);
  });

  it('the marked row stays on the same result when late rows arrive', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled());
    const { answer } = deferred(host);
    ctrlK();
    type('cats');
    expect(active()).toEqual(['Search Google for “cats”']);
    key('ArrowUp');
    await pause();
    await answer('cats', { google: ['cats video'], pages: [page('https://example.org/cats', 'Cats page')] });
    expect(options()).toEqual(['Cats one', 'Cats two', 'Search Google for “cats”', 'cats video', 'Cats page']);
    expect(active()).toEqual(['Cats two']);

    type('dog house');
    expect(active()).toEqual(['Search Google for “dog house”']); // no tab: the web row
    await pause();
    await answer('dog house', { google: ['dog house plans'], searches: ['dog house'] });
    expect(options()).toEqual(['Search Google for “dog house”', 'dog house plans']);
    expect(active()).toEqual(['Search Google for “dog house”']);
  });

  it('a Telex Backspace right before a letter replaces the typed letter, not only the completion', () => {
    const s = filled();
    addTab(s, 'g1', 'vn', { title: 'Vietnam', url: 'https://vietnam.vn/' });
    addTab(s, 'g1', 'hn', { title: 'Huong', url: 'https://huong.vn/' });
    renderApp(s);
    ctrlK();
    edit('vie', 'insertText', 5_000);
    expect(input().value).toBe('vietnam.vn/');
    edit('vie', 'deleteContentBackward', 6_000); // the input method's Backspace: it took the completion
    edit('vieê', 'insertText', 6_045); // and its letter, right after
    expect(input().value).toBe('viê');
    expect(selection()).toEqual([3, 3]);
    key('Escape');

    ctrlK();
    edit('huo', 'insertText', 7_000);
    expect(input().value).toBe('huong.vn/');
    edit('huo', 'deleteContentBackward', 8_000);
    edit('hu', 'deleteContentBackward', 8_020);
    edit('huươ', 'insertText', 8_040);
    expect(input().value).toBe('hươ');
  });

  it('a Backspace by hand takes only the completion, and the letter typed later is added', () => {
    const s = filled();
    addTab(s, 'g1', 'vn', { title: 'Vietnam', url: 'https://vietnam.vn/' });
    renderApp(s);
    ctrlK();
    edit('vie', 'insertText', 10_000);
    edit('vie', 'deleteContentBackward', 11_000);
    expect(input().value).toBe('vie');
    edit('vieê', 'insertText', 11_060); // more than 50 ms later: a key of its own
    expect(input().value).toBe('vieê');
  });

  it('while the answer for more text is on its way, the rows of the last answer that still match stay', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled());
    const { answer } = deferred(host);
    ctrlK();
    edit('ge');
    await pause();
    await answer('ge', {
      google: ['gemini', 'george'], searches: ['gemstones', 'get well'],
      pages: [page('https://example.org/gem', 'Gem shop'), page('https://example.org/get', 'Get started')],
    });
    expect(options()).toEqual(['Search Google for “ge”', 'gemini', 'george', 'gemstones', 'get well', 'Gem shop', 'Get started']);
    edit('gem');
    expect(options()).toEqual(['Search Google for “gem”', 'gemini', 'gemstones', 'Gem shop']);
    expect(input().value).toBe('gem'); // example.org/gem does not start with "gem": nothing to complete
    await pause();
    await answer('gem', { google: ['gem tv'] });
    expect(options()).toEqual(['Search Google for “gem”', 'gem tv']);
  });

  it('"g" completes github.com from history; typing "i" keeps the completion before a new answer; Enter opens github', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled());
    const { answer } = deferred(host);
    ctrlK();
    edit('g');
    await pause();
    await answer('g', { pages: [page('https://github.com/', 'GitHub')] });
    expect(input().value).toBe('github.com/');
    expect(selection()).toEqual([1, 11]);
    edit('gi'); // the letter replaced the selection, and matches
    expect(input().value).toBe('github.com/');
    expect(selection()).toEqual([2, 11]);
    expect(active()).toEqual(['GitHub']);
    key('Enter');
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://github.com/' }]);
  });

  it('a Google suggestion or a past search is searched for on Google, even when it looks like an address', async () => {
    vi.useFakeTimers();
    const { host } = renderApp(filled(), (h) => h.suggest.mockResolvedValue(remote({ google: ['node.js'], searches: ['nodejs.org'] })));
    const runRow = async (title: string) => {
      ctrlK();
      type('node');
      await pause();
      fireEvent.click(option(title));
    };
    await runRow('node.js');
    await runRow('nodejs.org');
    expect(host.sent).toEqual([
      { type: 'openUrl', url: 'https://www.google.com/search?q=node.js' },
      { type: 'openUrl', url: 'https://www.google.com/search?q=nodejs.org' },
    ]);
  });

  it('rows moving under a still pointer do not move the mark', () => {
    renderApp(filled());
    ctrlK();
    type('cats');
    fireEvent.pointerMove(option('Cats two'), { clientX: 10, clientY: 50 });
    expect(active()).toEqual(['Cats two']);
    key('ArrowUp');
    expect(active()).toEqual(['Cats one']);
    fireEvent.pointerMove(option('Search Google for “cats”'), { clientX: 10, clientY: 50 }); // the list moved, not the pointer
    expect(active()).toEqual(['Cats one']);
    fireEvent.pointerMove(option('Search Google for “cats”'), { clientX: 12, clientY: 52 });
    expect(active()).toEqual(['Search Google for “cats”']);
  });

  it('googleSuggestions off: host.suggest is called with google: false', async () => {
    vi.useFakeTimers();
    const s = filled();
    s.settings.googleSuggestions = false;
    const { host } = renderApp(s);
    ctrlK();
    type('x');
    await pause();
    expect(host.suggest).toHaveBeenCalledWith('x', { google: false, signal: expect.any(AbortSignal) });
  });
});
