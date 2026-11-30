import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../src/core/types';
import { addGroup, addTab, addWorkspace, baseState } from './fakeHost';
import { inPanel, item, menuItems, renderApp, tile, tiles } from './render';

/** Column 0: Ungrouped (u). Column 1: A (a1 a2 a3), shut (s1), B (b1 b2). Column 2: C (c1). */
function board(): AppState {
  const s = baseState();
  addTab(s, 'u1', 'u');
  addGroup(s, 'C', {}, 2);
  addTab(s, 'C', 'c1');
  addGroup(s, 'A', {}, 1);
  for (const id of ['a1', 'a2', 'a3']) addTab(s, 'A', id);
  addGroup(s, 'shut', { collapsed: true }, 1);
  addTab(s, 'shut', 's1');
  addGroup(s, 'B', {}, 1);
  for (const id of ['b1', 'b2']) addTab(s, 'B', id);
  addWorkspace(s, 'w2', 'Side');
  addTab(s, 'w2-u', 'other');
  return s;
}

const selected = () => tiles().filter((id) => tile(id!).closest('li')!.dataset.selected === 'true');
const ctrl = (id: string) => fireEvent.click(tile(id), { ctrlKey: true });
const shift = (id: string) => fireEvent.click(tile(id), { shiftKey: true });
const main = () => screen.getByRole('main');
const pointer = { button: 0, isPrimary: true, pointerId: 1 };
const button = (name: string) => screen.getByRole('button', { name });
const card = () => screen.queryByTestId('drag-card');

/** Presses on an element and moves beyond the 6 px. */
async function pick(source: Element) {
  fireEvent.pointerDown(source, { ...pointer, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(document, { ...pointer, clientX: 30, clientY: 10 });
  await act(async () => {});
}
/** jsdom has no layout: what lies under the pointer is said here. */
async function moveTo(element: Element | null) {
  document.elementFromPoint = () => element;
  fireEvent.pointerMove(document, { ...pointer, clientX: 40, clientY: 10 });
  await act(async () => {});
}
async function release() {
  fireEvent.pointerUp(document, { ...pointer, clientX: 40, clientY: 10 });
  await act(async () => {});
}
const escape = () => act(async () => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape' });
});

afterEach(async () => {
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  vi.useRealTimers();
  await new Promise((resolve) => { setTimeout(resolve, 60); }); // until the sensor stops swallowing clicks
});

describe('selection', () => {
  it('Ctrl toggles, Shift selects a range in visual order, Escape and empty click clear', async () => {
    renderApp(board());
    ctrl('a2');
    ctrl('c1');
    expect(selected()).toEqual(['a2', 'c1']);
    ctrl('a2');
    expect(selected()).toEqual(['c1']);
    ctrl('a2');
    shift('b1'); // from a2, across the collapsed group
    expect(selected()).toEqual(['a2', 'a3', 'b1']);
    shift('u'); // the anchor stays
    expect(selected()).toEqual(['u', 'a1', 'a2']);
    await escape();
    expect(selected()).toEqual([]);
    ctrl('a1');
    fireEvent.pointerDown(main(), pointer);
    fireEvent.pointerUp(main(), pointer);
    expect(selected()).toEqual([]);
  });

  it('the range follows what is shown where columns fold', () => {
    const s = board();
    addGroup(s, 'D', {}, 3);
    addTab(s, 'D', 'd1');
    renderApp(s); // 1024 px: 3 columns, the fourth is shown under the first
    ctrl('u');
    shift('d1');
    expect(selected()).toEqual(['u', 'd1']);
  });

  it('Ctrl+click selects and does not open the tab', async () => {
    const { host, user } = renderApp(board());
    ctrl('a1');
    shift('a3');
    expect(host.sent).toEqual([]);
    await user.click(tile('a2'));
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'a2' }]);
    expect(selected()).toEqual([]);
    shift('b1'); // a click that opens sets the anchor
    expect(selected()).toEqual(['a2', 'a3', 'b1']);
  });

  it('Shift without an anchor selects the tile alone', () => {
    renderApp(board());
    shift('a3');
    expect(selected()).toEqual(['a3']);
    shift('b2');
    expect(selected()).toEqual(['a3', 'b1', 'b2']);
  });

  it('Escape closes an open menu or dialog, and a field, first', async () => {
    const { user } = renderApp(board());
    ctrl('a1');
    fireEvent.contextMenu(tile('a1'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(selected()).toEqual(['a1']);
    await user.click(inPanel('A').getByRole('button', { name: 'Open a page in A' }));
    await user.keyboard('{Escape}');
    expect(selected()).toEqual(['a1']);
    await user.click(inPanel('A').getByRole('button', { name: 'Options of A' }));
    await user.click(item('Delete group'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(selected()).toEqual(['a1']);
    await user.keyboard('{Escape}');
    expect(selected()).toEqual([]);
  });

  it('is gone after a workspace switch and back', async () => {
    const { user } = renderApp(board());
    ctrl('a1');
    await user.click(button('Side'));
    await user.click(button('Main'));
    expect(selected()).toEqual([]);
    shift('b1');
    expect(selected()).toEqual(['b1']); // and so is the anchor
  });

  it('ids that disappear leave it, also into a collapsed group', () => {
    const { change } = renderApp(board());
    ctrl('a1');
    ctrl('a2');
    ctrl('b1');
    change((s) => { delete s.tabs.a1; s.groups.A!.tabIds = ['a2', 'a3']; });
    expect(selected()).toEqual(['a2', 'b1']);
    change((s) => { s.groups.B!.collapsed = true; });
    change((s) => { s.groups.B!.collapsed = false; });
    expect(selected()).toEqual(['a2']);
  });

  it('Delete on a selected tile closes the selection at once and moves the focus on', () => {
    const { host } = renderApp(board());
    ctrl('c1');
    ctrl('a2');
    ctrl('a3');
    tile('a1').focus();
    fireEvent.keyDown(tile('a1'), { key: 'Delete' }); // not in the selection
    expect(host.sent).toEqual([{ type: 'closeTabs', tabIds: ['a1'] }]);
    tile('a3').focus();
    fireEvent.keyDown(tile('a3'), { key: 'Delete' });
    expect(host.sent[1]).toEqual({ type: 'closeTabs', tabIds: ['a2', 'a3', 'c1'] });
    expect(document.activeElement).toBe(tile('b1'));
  });

  it('the menu of a selected tile acts on the whole selection', async () => {
    const s = board();
    s.tabs.a2!.status = 'ghost';
    const { host, user } = renderApp(s);
    for (const id of ['b1', 'a1', 'a2']) ctrl(id);
    const open = (id: string) => fireEvent.contextMenu(tile(id));
    open('a1');
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('3 tabs');
    expect(menuItems()).toEqual([
      'Sleep 2 tabs', 'Never sleep', 'Pin 3 tabs to Frequent', 'Move 3 tabs to', 'Move 3 tabs to Inactive', 'Close 3 tabs',
    ]);
    const ids = ['a1', 'a2', 'b1'];
    await user.click(item('Sleep 2 tabs'));
    open('a1');
    await user.click(item('Never sleep'));
    open('a1');
    expect(item('Never sleep').getAttribute('aria-checked')).toBe('true');
    await user.click(item('Pin 3 tabs to Frequent'));
    open('b1');
    await user.hover(item('Move 3 tabs to'));
    await user.click(item('C'));
    open('a1');
    await user.hover(item('Move 3 tabs to'));
    await user.click(item('Side'));
    expect(host.sent.filter((c) => c.type !== 'addLinks')).toEqual([
      { type: 'sleepTabs', tabIds: ['a1', 'b1'] },
      { type: 'setNeverSleep', tabIds: ids, value: true },
      { type: 'pinTabs', tabIds: ids, workspaceId: 'w1' },
      { type: 'moveTabs', tabIds: ids, groupId: 'C', index: 1 },
      // All in C by now, in the order chosen.
      { type: 'moveTabsToWorkspace', tabIds: ids, workspaceId: 'w2' },
    ]);
  });

  it('closing and stashing from the menu take the whole selection; another tile\'s menu is its own', async () => {
    const { host, user } = renderApp(board());
    ctrl('a1');
    ctrl('a2');
    fireEvent.contextMenu(tile('a3'));
    expect(menuItems()).toContain('Open');
    await user.click(item('Close'));
    expect(host.sent).toEqual([{ type: 'closeTabs', tabIds: ['a3'] }]);
    fireEvent.contextMenu(tile('a1'));
    await user.click(item('Move 2 tabs to Inactive'));
    expect(host.sent[1]).toEqual({ type: 'stashTabs', tabIds: ['a1', 'a2'] });
    ctrl('b1');
    ctrl('b2');
    fireEvent.contextMenu(tile('b1'));
    await user.click(item('Close 2 tabs'));
    expect(host.sent[2]).toEqual({ type: 'closeTabs', tabIds: ['b1', 'b2'] });
  });

  it('selecting a tile renders that tile alone', () => {
    const { host } = renderApp(board());
    host.faviconUrl.mockClear();
    ctrl('a1');
    expect(host.faviconUrl.mock.calls.map(([url]) => url)).toEqual(['https://a1.example.com/']);
  });
});

describe('marquee', () => {
  /** Tiles 100 px wide and 20 px high, one below the other in the order of the document. */
  function layOut() {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const n = tiles().indexOf(this.dataset.tabId);
      return n < 0 ? new DOMRect(0, 0, 0, 0) : new DOMRect(0, n * 20, 100, 20);
    });
  }
  const drag = (from: Element, y1: number, y2: number, init: object = {}) => {
    fireEvent.pointerDown(from, { ...pointer, ...init, clientX: 150, clientY: y1 });
    fireEvent.pointerMove(from, { ...pointer, ...init, clientX: 50, clientY: y2 });
  };
  const end = () => fireEvent.pointerUp(main(), pointer);
  const marquee = () => document.querySelector('.marquee');

  it('selects the tiles it touches, live; Ctrl adds; Escape gives back what was selected', async () => {
    renderApp(board());
    layOut(); // u a1 a2 a3 b1 b2 c1
    ctrl('c1');
    drag(main(), 25, 65);
    expect(marquee()).not.toBeNull();
    expect(selected()).toEqual(['a1', 'a2', 'a3']);
    fireEvent.pointerMove(main(), { ...pointer, clientX: 50, clientY: 45 });
    expect(selected()).toEqual(['a1', 'a2']);
    end();
    expect(marquee()).toBeNull();
    expect(selected()).toEqual(['a1', 'a2']);
    drag(main(), 85, 95, { ctrlKey: true });
    end();
    expect(selected()).toEqual(['a1', 'a2', 'b1']);
    drag(main(), 5, 15);
    expect(selected()).toEqual(['u']);
    await escape();
    expect(selected()).toEqual(['a1', 'a2', 'b1']);
    expect(marquee()).toBeNull();
    end();
    expect(selected()).toEqual(['a1', 'a2', 'b1']);
  });

  it('a Shift range starts at its first tile, and Delete works at once', () => {
    const { host } = renderApp(board());
    layOut();
    drag(main(), 25, 45);
    end();
    expect(document.activeElement).toBe(tile('a1'));
    fireEvent.keyDown(document.activeElement!, { key: 'Delete' });
    expect(host.sent).toEqual([{ type: 'closeTabs', tabIds: ['a1', 'a2'] }]);
  });

  it('starts in the empty area of a panel too, never on tiles, buttons, headers and inputs', async () => {
    const { user } = renderApp(board());
    layOut();
    drag(inPanel('A').getByRole('list'), 25, 45);
    expect(selected()).toEqual(['a1', 'a2']);
    end();
    await user.click(inPanel('A').getByRole('button', { name: 'Open a page in A' }));
    for (const from of [
      tile('c1'), screen.getByRole('textbox'), button('Collapse A'), screen.getByRole('heading', { name: 'A' }), button('Close Title c1'),
    ]) {
      drag(from, 5, 200);
      expect(marquee()).toBeNull();
      await escape(); // the drag that has begun instead
      fireEvent.pointerUp(document, pointer);
    }
    expect(selected()).toEqual([]);
  });
});

describe('dragging', () => {
  it('dragging an unselected tile drags only it; dragging a selected one drags the whole selection in visual order', async () => {
    const { host } = renderApp(board());
    for (const id of ['c1', 'b1', 'a2']) ctrl(id);
    await pick(tile('a1'));
    await moveTo(button('Side'));
    await release();
    expect(host.sent).toEqual([{ type: 'moveTabsToWorkspace', tabIds: ['a1'], workspaceId: 'w2' }]);
    expect(selected()).toEqual(['a2', 'b1', 'c1']);
    await pick(tile('b1'));
    expect(card()!.querySelector('.drag-count')!.textContent).toBe('3');
    await moveTo(screen.getByTestId('inactive-zone'));
    await release();
    expect(host.sent[1]).toEqual({ type: 'stashTabs', tabIds: ['a2', 'b1', 'c1'] });
  });

  it('the Frequent button and the Inactive bar take tabs; the bar is there only while tabs are dragged', async () => {
    const { host } = renderApp(board());
    expect(screen.queryByTestId('inactive-zone')).toBeNull();
    await pick(tile('a1'));
    expect(screen.getByTestId('inactive-zone').textContent).toContain('Inactive');
    await moveTo(button('Frequent'));
    await release();
    expect(screen.queryByTestId('inactive-zone')).toBeNull();
    expect(host.sent).toEqual([{ type: 'pinTabs', tabIds: ['a1'], workspaceId: 'w1' }]);
    await pick(screen.getByRole('heading', { name: 'A' }));
    expect(card()!.textContent).toContain('A');
    expect(screen.queryByTestId('inactive-zone')).toBeNull();
    await moveTo(button('Side'));
    await release();
    expect(host.sent[1]).toEqual({ type: 'moveGroupToWorkspace', id: 'A', workspaceId: 'w2' });
  });

  it('Escape cancels the drag and keeps the selection', async () => {
    const { host } = renderApp(board());
    ctrl('a1');
    await pick(tile('a1'));
    await moveTo(button('Side'));
    await escape();
    expect(card()).toBeNull();
    await release();
    expect(host.sent).toEqual([]);
    expect(selected()).toEqual(['a1']);
  });

  it('a drop nowhere does nothing, and neither does one of tabs that are gone', async () => { // Review Focus 4
    const { host, change } = renderApp(board());
    await pick(tile('a1'));
    await moveTo(null);
    await release();
    await pick(tile('a1'));
    await moveTo(button('Side'));
    change((s) => { delete s.tabs.a1; s.groups.A!.tabIds = ['a2', 'a3']; });
    await release();
    expect(host.sent).toEqual([]);
    expect(tiles()).toEqual(['u', 'a2', 'a3', 'b1', 'b2', 'c1']);
    expect(card()).toBeNull();
  });

  it('a press that moves less than 6 px opens the tab; the end of a drag does not', async () => {
    const { host } = renderApp(board());
    const press = (x: number) => {
      fireEvent.pointerDown(tile('a1'), { ...pointer, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(document, { ...pointer, clientX: x, clientY: 10 });
    };
    press(15);
    expect(card()).toBeNull();
    fireEvent.pointerUp(document, pointer);
    fireEvent.click(tile('a1'));
    expect(host.sent).toEqual([{ type: 'openTab', tabId: 'a1' }]);
    press(17);
    expect(card()).not.toBeNull();
    fireEvent.pointerUp(document, pointer);
    fireEvent.click(tile('a1'));
    await act(async () => {});
    expect(host.sent).toHaveLength(1);
  });

  it('other buttons of the mouse, inputs and buttons start no drag', async () => {
    const { user } = renderApp(board());
    fireEvent.pointerDown(tile('a1'), { ...pointer, button: 2, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(document, { ...pointer, clientX: 30, clientY: 0 });
    expect(card()).toBeNull();
    await user.dblClick(screen.getByRole('heading', { name: 'A' }));
    for (const source of [screen.getByRole('textbox'), button('Collapse B'), button('Close Title a1')]) {
      await pick(source);
      expect(card()).toBeNull();
      await release();
    }
  });

  it('hovering a workspace tab for 500 ms while dragging selects it', async () => {
    const { host } = renderApp(board());
    vi.useFakeTimers();
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    await pick(tile('a1'));
    await moveTo(button('Side'));
    wait(400);
    await moveTo(null);
    wait(400);
    await moveTo(button('Main')); // already shown
    wait(600);
    expect(host.sent).toEqual([]);
    await moveTo(button('Side'));
    wait(499);
    expect(host.sent).toEqual([]);
    wait(1);
    expect(host.sent).toEqual([{ type: 'selectWorkspace', id: 'w2' }]);
    await act(async () => {});
    expect(card()!.textContent).toContain('Title a1'); // its tile is not there any more
    await release();
    expect(host.sent[1]).toEqual({ type: 'moveTabsToWorkspace', tabIds: ['a1'], workspaceId: 'w2' });
  });

  it('workspace tabs are reordered by dragging', async () => {
    const { host } = renderApp(board());
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(this.dataset.workspaceId === 'w2' ? 15 : 0, 0, 15, 20);
    });
    await pick(button('Main'));
    await moveTo(button('Side')); // x = 40: past its middle
    await release();
    expect(host.sent).toEqual([{ type: 'reorderWorkspaces', order: ['w2', 'w1'] }]);
  });

  it('dragging over tiles renders none of 400, beyond the one that is dragged', async () => {
    const s = baseState();
    for (let g = 0; g < 10; g++) {
      addGroup(s, `g${g}`, {}, g % 4);
      for (let t = 0; t < 40; t++) addTab(s, `g${g}`, `t${g}-${t}`);
    }
    const { host } = renderApp(s);
    host.faviconUrl.mockClear(); // called once for every tile that renders, and by the card
    await pick(tile('t0-0'));
    expect(card()).not.toBeNull();
    host.faviconUrl.mockClear();
    const over = ['t0-5', 't1-3', 't2-39', 't3-0', 't9-9', 't1-1'];
    for (const id of over) await moveTo(tile(id));
    await moveTo(null);
    expect(new Set(host.faviconUrl.mock.calls.map(([url]) => url)).size).toBe(0);
    await escape();
    expect(card()).toBeNull();
  });

  it('Space picks a focused tile up; keys that follow at once belong to the drag, later ones do not', async () => {
    const { host } = renderApp(board());
    tile('a1').focus();
    const key = (code: string, init: object = {}) => fireEvent.keyDown(document.activeElement!, { key: code === 'Space' ? ' ' : code, code, ...init });
    key('Space');
    expect(card()!.textContent).toContain('Title a1');
    key('Space', { repeat: true }); // held down
    key('Delete');
    expect(card()).not.toBeNull();
    key('Escape');
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 10); }); });
    expect(card()).toBeNull();
    expect(key('Enter')).toBe(true); // not prevented: it opens the tab
    expect(host.sent).toEqual([]);
    button('Main').focus();
    key('Space');
    expect(card()).toBeNull();
  });

  it.each([0, 5_000])('an arrow key measures each tile about once among 400 (first tile at y = %i)', async (top) => {
    const s = baseState();
    for (let t = 0; t < 400; t++) addTab(s, 'u1', `t${t}`);
    renderApp(s);
    window.scrollBy = () => {};
    tile('t3').focus();
    const measured = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const id = this.matches('li') ? this.querySelector<HTMLElement>('[data-tab-id]')?.dataset.tabId : undefined;
      return id ? new DOMRect(0, top + Number(id.slice(1)) * 20, 100, 20) : new DOMRect(0, 0, 100, 10_000);
    });
    const key = (code: string) => act(async () => { fireEvent.keyDown(document.activeElement!, { key: code, code }); });
    await key('Space');
    measured.mockClear();
    await key('ArrowDown');
    fireEvent.scroll(window);
    expect(document.querySelector('[id^="DndLiveRegion"]')!.textContent).toBe('Place 6 in Ungrouped.');
    expect(measured.mock.calls.length).toBeLessThan(500);
    await escape();
  });

  it('says what happens, for those who cannot see it', async () => {
    renderApp(board());
    expect(tile('a1').getAttribute('aria-describedby')).toBe('drag-help');
    expect(document.getElementById('drag-help')!.textContent).toContain('Space');
    const said = () => document.querySelector('[id^="DndLiveRegion"]')!.textContent;
    await pick(tile('a1'));
    expect(said()).toBe('Picked up Title a1.');
    await moveTo(button('Side'));
    expect(said()).toBe('Workspace Side.');
    await release();
    expect(said()).toBe('Moved Title a1 to workspace Side.');
    await pick(tile('a2'));
    await moveTo(null);
    await release();
    expect(said()).toBe('Nothing was moved.');
  });
});

describe('the scrolling of a marquee', () => {
  /** How far it scrolls in a second with this many frames, with the pointer at y. */
  function scrolled(frames: number, y: number): number {
    const { unmount } = renderApp(board());
    let total = 0;
    let next: FrameRequestCallback = () => {};
    window.scrollBy = ((o: ScrollToOptions) => { total += o.top!; }) as typeof window.scrollBy;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => { next = f; return 1; });
    fireEvent.pointerDown(main(), { ...pointer, clientX: 100, clientY: 300 });
    fireEvent.pointerMove(main(), { ...pointer, clientX: 100, clientY: y });
    for (let i = 0; i <= frames; i++) next((i * 1000) / frames);
    fireEvent.pointerUp(main(), pointer);
    vi.mocked(window.requestAnimationFrame).mockRestore();
    unmount();
    return total;
  }

  it('depends on the time and not on the frames, and has a limit', () => {
    const y = window.innerHeight - 20;
    expect(scrolled(60, y)).toBeGreaterThan(100);
    expect(Math.abs(scrolled(60, y) - scrolled(240, y))).toBeLessThanOrEqual(15);
    expect(scrolled(60, 100_000)).toBeLessThanOrEqual(900);
    expect(scrolled(60, 100_000)).toBeGreaterThan(scrolled(60, y));
    expect(scrolled(60, -100_000)).toBeGreaterThanOrEqual(-900);
    expect(scrolled(60, -100_000)).toBeLessThan(-100);
    expect(scrolled(60, 300)).toBe(0);
  });

  it('does not jump after a frame that came late', () => {
    expect(scrolled(1, 100_000)).toBeLessThan(100);
  });
});

describe('the state shown before the engine answers', () => {
  /** A host whose engine answers when told to. */
  function slow() {
    let reply!: (notices: string[]) => void;
    const app = renderApp(board(), (host) => {
      const dispatch = host.dispatch;
      host.dispatch = async (command) => {
        const notices = await new Promise<string[]>((resolve) => { reply = resolve; });
        return notices.length > 0 ? { notices } : dispatch(command);
      };
    });
    const answer = (...notices: string[]) => act(async () => reply(notices));
    const drop = async () => {
      await pick(tile('a1'));
      await moveTo(button('Side'));
      await release();
    };
    return { ...app, answer, drop };
  }

  it('shows the expected order at once and never touches the host\'s state', async () => {
    const { host, drop, answer } = slow();
    const given = host.getState();
    const before = structuredClone(given);
    await drop();
    expect(tiles()).toEqual(['u', 'a2', 'a3', 'b1', 'b2', 'c1']);
    expect(host.getState()).toBe(given);
    expect(given).toEqual(before);
    await answer();
    expect(tiles()).toEqual(['u', 'a2', 'a3', 'b1', 'b2', 'c1']);
    expect(host.getState().groups['w2-u']!.tabIds).toEqual(['other', 'a1']);
  });

  it('a notice takes it back', async () => {
    const { drop, answer } = slow();
    await drop();
    await answer('Could not');
    expect(tiles()).toContain('a1');
    expect(screen.getByText('Could not')).toBeTruthy();
  });

  it('the next state of the host replaces it', async () => {
    const { drop, change } = slow();
    await drop();
    change((s) => { s.tabs.a1!.title = 'Elsewhere'; });
    expect(tile('a1').textContent).toBe('Elsewhere');
  });

  it('ends after 1.5 s without one', async () => {
    const { drop } = slow();
    vi.useFakeTimers();
    await drop();
    act(() => { vi.advanceTimersByTime(1499); });
    expect(tiles()).not.toContain('a1');
    act(() => { vi.advanceTimersByTime(1); });
    expect(tiles()).toContain('a1');
  });
});
