import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../src/core/types';
import { card, moveTo, pick, release, settleDrag } from './drag';
import { addGroup, addLinks, addNote, addTab, addTodo, addWorkspace, baseState } from './fakeHost';
import { renderApp, tile } from './render';

const button = (name: string) => screen.getByRole('button', { name });
const heading = (name: string) => screen.getByRole('heading', { name });
const linkButton = (id: string) => document.querySelector<HTMLButtonElement>(`button[data-link-id="${id}"]`)!;
const region = () => document.getElementById('frequent')!;
const closed = () => region().hasAttribute('inert');
const column = (board: string, n: number) => document.querySelector(`[data-board="${board}"] > [data-column="${n}"]`)!;
const mark = () => document.querySelector<HTMLElement>('.drop-mark');

afterEach(async () => {
  vi.useRealTimers();
  await settleDrag();
});

function board(): AppState {
  const s = baseState();
  addTab(s, 'u1', 't1');
  addTab(s, 'u1', 't2');
  addGroup(s, 'g1');
  addLinks(s, 'Daily', ['one', 'two']);
  addLinks(s, 'Work', ['three'], { column: 1 });
  addNote(s, 'Ideas', 'text', { column: 2 });
  addTodo(s, 'Chores', ['Dishes'], { board: 'tabs', column: 2 });
  return s;
}
function open(s = board()) {
  const app = renderApp(s);
  fireEvent.click(button('Frequent'));
  return app;
}
/** Rows 20 px high, one below the other, for the items of a list. The pointer, at y = 10, is in the lower half of the first. */
function layOut() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const n = this.matches('.tiles > li') ? [...this.parentElement!.children].indexOf(this) : -1;
    return n < 0 ? new DOMRect(0, 0, 100, 200) : new DOMRect(0, n * 20 - 4, 100, 20);
  });
}

describe('dropping in Frequent', () => {
  it('tabs on a links widget become links at that place, and stay', async () => {
    const { host } = open();
    layOut();
    await pick(tile('t1'));
    await moveTo(linkButton('two'));
    expect(mark()!.dataset.kind).toBe('line');
    await release();
    expect(host.sent).toEqual([{
      type: 'addLinks', widgetId: 'Daily', index: 1, links: [{ url: 'https://t1.example.com/', title: 'Title t1' }],
    }]);
    expect(tile('t1')).toBeTruthy();
  });

  it('tabs on a collapsed or empty links widget go to its end', async () => {
    const s = board();
    s.widgets.Daily!.collapsed = true;
    addLinks(s, 'None', [], { column: 1 });
    const { host } = open(s);
    await pick(tile('t1'));
    await moveTo(heading('Daily'));
    expect(mark()!.dataset.kind).toBe('box');
    await release();
    expect(host.sent.pop()).toMatchObject({ type: 'addLinks', widgetId: 'Daily', index: 2 });
    await settleDrag();
    await pick(tile('t1'));
    await moveTo(heading('None'));
    await release();
    expect(host.sent.pop()).toMatchObject({ type: 'addLinks', widgetId: 'None', index: 0 });
  });

  it.each([
    ['a cell', () => column('frequent', 1)], ['a note', () => heading('Ideas')], ['its edge', region],
  ])('tabs on %s are pinned', async (_where, where) => {
    const { host } = open();
    await pick(tile('t1'));
    await moveTo(where());
    expect(mark()!.dataset.kind).toBe('box');
    await release();
    expect(host.sent).toEqual([{ type: 'pinTabs', tabIds: ['t1'], workspaceId: 'w1' }]);
  });

  it('links are reordered, go to another widget, and nowhere else', async () => {
    const { host } = open();
    layOut();
    await pick(linkButton('three'));
    expect(card()!.textContent).toContain('Link three');
    expect(linkButton('three').closest('li')!.dataset.dragged).toBe('true');
    for (const nowhere of [heading('Ideas'), heading('g1'), column('tabs', 1), button('Frequent'), region()]) {
      await moveTo(nowhere);
      expect(mark()).toBeNull();
    }
    await moveTo(linkButton('one'));
    // The sensor swallows clicks for 50 ms after the drop. On a slow machine that passes before the click below, so time stands still.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await release();
    await vi.advanceTimersByTimeAsync(1);
    expect(host.sent).toEqual([{ type: 'moveLink', linkId: 'three', fromWidgetId: 'Work', toWidgetId: 'Daily', index: 1 }]);
    fireEvent.click(linkButton('three')); // the end of a drag opens nothing
    expect(host.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60);
    vi.useRealTimers();
    await settleDrag();
    await pick(linkButton('two')); // third by now
    await moveTo(linkButton('one'));
    await release();
    expect(host.sent[1]).toEqual({ type: 'moveLink', linkId: 'two', fromWidgetId: 'Daily', toWidgetId: 'Daily', index: 1 });
  });

  it('panels are dragged by the header: between columns, and notes and to-dos to and from the tab board', async () => {
    const { host } = open();
    let under: Element;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(this.hasAttribute('data-column') && this !== under ? 500 : 0, 0, 100, 100);
    });
    const move = async (title: string, to: Element) => {
      under = to;
      await pick(heading(title));
      await moveTo(to);
      await release();
      await settleDrag();
    };
    await move('Daily', column('frequent', 1));
    expect(host.sent.pop()).toMatchObject({ type: 'movePanel', panel: { kind: 'links', id: 'Daily' }, board: 'frequent', column: 1 });
    await move('Ideas', column('tabs', 1));
    expect(host.sent.pop()).toMatchObject({ type: 'movePanel', panel: { kind: 'note', id: 'Ideas' }, board: 'tabs', column: 1 });
    await move('Chores', column('frequent', 2));
    expect(host.sent.pop()).toMatchObject({ type: 'movePanel', panel: { kind: 'todo', id: 'Chores' }, board: 'frequent', column: 2 });
    await move('Work', column('tabs', 1)); // links stay in Frequent
    await move('g1', column('frequent', 1)); // and groups out of it
    expect(host.sent).toEqual([]);
  });
});

describe('the Frequent button during a drag', () => {
  it('opens it when it is hovered for 500 ms', async () => {
    const { host } = renderApp(board());
    vi.useFakeTimers();
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    await pick(tile('t1'));
    await moveTo(button('Frequent'));
    wait(400);
    await moveTo(null);
    wait(400);
    expect(closed()).toBe(true);
    await moveTo(button('Frequent').querySelector('span')!);
    wait(499);
    expect(closed()).toBe(true);
    wait(1);
    expect(closed()).toBe(false);
    await moveTo(null);
    await moveTo(button('Frequent'));
    wait(600);
    expect(closed()).toBe(false); // it does not close it again
    await moveTo(linkButton('one'));
    await release();
    expect(host.sent[0]).toMatchObject({ type: 'addLinks', widgetId: 'Daily' });
  });

  it('opens it for a panel, not for a workspace, and the F key does nothing meanwhile', async () => {
    const s = board();
    addWorkspace(s, 'w2', 'Side');
    renderApp(s);
    vi.useFakeTimers();
    const hover = async (source: Element) => {
      await pick(source);
      fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF' });
      expect(closed()).toBe(true);
      await moveTo(button('Frequent'));
      act(() => { vi.advanceTimersByTime(600); });
    };
    await hover(button('Side'));
    expect(closed()).toBe(true);
    await release();
    await act(async () => { vi.advanceTimersByTime(100); });
    await hover(heading('Chores'));
    expect(closed()).toBe(false);
    await release();
    await act(async () => { vi.advanceTimersByTime(100); });
  });

  it('moving over links renders none of them', async () => {
    const s = baseState();
    addTab(s, 'u1', 't1');
    addLinks(s, 'Many', Array.from({ length: 100 }, (_, i) => `l${i}`));
    const { host } = open(s);
    await pick(linkButton('l0'));
    host.faviconUrl.mockClear();
    for (const id of ['l5', 'l50', 'l99', 'l1']) await moveTo(linkButton(id));
    await moveTo(null);
    expect(new Set(host.faviconUrl.mock.calls.map(([url]) => url)).size).toBe(0);
    await release();
  });
});
