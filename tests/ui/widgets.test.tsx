import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState, Command, Widget } from '../../src/core/types';
import { moveTo, pick, release, settleDrag } from './drag';
import { addLinks, addNote, addTodo, addWorkspace, baseState, type FakeHost } from './fakeHost';
import { inPanel, item, menuItems, panel, renderApp } from './render';

const links = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-link-id]')];
const linkIds = () => links().map((b) => b.dataset.linkId);
const button = (name: string) => screen.getByRole('button', { name });
const field = (name: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name });
const type = (element: Element, value: string) => fireEvent.change(element, { target: { value } });
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const focus = (element: HTMLElement) => act(() => element.focus());
const blur = (element: HTMLElement) => act(() => element.blur());
const toggleFrequent = () => fireEvent.click(button('Frequent'));

afterEach(async () => {
  vi.useRealTimers();
  await settleDrag();
});

/** The app with Frequent open. */
function open(fill: (s: AppState) => void, setUp?: (host: FakeHost) => void) {
  const s = baseState();
  fill(s);
  const app = renderApp(s, setUp);
  toggleFrequent();
  return { ...app, widget: <K extends Widget['kind']>(id: string) => app.host.getState().widgets[id] as Extract<Widget, { kind: K }> };
}

describe('a note', () => {
  const note = (text = 'Old') => open((s) => { addNote(s, 'Ideas', text); addWorkspace(s, 'w2', 'Side'); });
  const save = (text: string) => ({ type: 'updateWidget', id: 'Ideas', patch: { text } });

  it('note saves 400 ms after typing and on blur; a remote update does not overwrite a focused note', async () => {
    const { host, change } = note();
    vi.useFakeTimers();
    const text = field('Ideas');
    focus(text);
    type(text, 'New');
    await wait(399);
    expect(host.sent).toEqual([]);
    type(text, 'Newer'); // typing on waits again
    await wait(399);
    expect(host.sent).toEqual([]);
    await wait(1);
    expect(host.sent).toEqual([save('Newer')]);

    type(text, 'Newest');
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'Remote' }); });
    expect(text.value).toBe('Newest');
    await act(async () => text.blur());
    expect(host.sent).toEqual([save('Newer'), save('Newest')]);
    await wait(1000);
    expect(host.sent).toHaveLength(2);
    expect(text.value).toBe('Newest');

    focus(text); // and without typing: shown once the focus is gone, and not overwritten
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'Remote 2' }); });
    expect(text.value).toBe('Newest');
    blur(text);
    await wait(1000);
    expect(text.value).toBe('Remote 2');
    expect(host.sent).toHaveLength(2);
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'Remote 3' }); });
    expect(text.value).toBe('Remote 3');
  });

  it.each([
    ['the page goes away', () => fireEvent(window, new Event('pagehide'))],
    ['the page is hidden', () => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      fireEvent(document, new Event('visibilitychange'));
    }],
    ['the workspace is switched', () => fireEvent.click(button('Side'))],
    ['it is collapsed', () => fireEvent.click(button('Collapse Ideas'))],
    ['the page is unmounted', () => {}],
  ])('is saved at once when %s', async (how, leave) => {
    const { host, unmount } = note();
    focus(field('Ideas'));
    type(field('Ideas'), 'Unsaved');
    await act(async () => { leave(); });
    if (how === 'the page is unmounted') unmount();
    expect(host.sent.filter((c) => c.type === 'updateWidget' && 'text' in c.patch)).toEqual([save('Unsaved')]);
  });

  it('is saved when Frequent closes', async () => {
    const { widget, host } = note();
    vi.useFakeTimers();
    type(field('Ideas'), 'Unsaved');
    toggleFrequent();
    await wait(300);
    expect(host.sent).toEqual([save('Unsaved')]);
    expect(widget<'note'>('Ideas').text).toBe('Unsaved');
  });

  it('what could not be saved stays, also through other changes, and is tried again', async () => {
    const { host, change } = note();
    vi.useFakeTimers();
    const text = field('Ideas');
    const dispatch = host.dispatch;
    host.dispatch = async (command) => { host.sent.push(command); return { notices: ['Reload this page.'] }; };
    type(text, 'Precious');
    await wait(400);
    expect(host.sent).toEqual([save('Precious')]);
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'Remote' }); });
    expect(text.value).toBe('Precious');
    host.dispatch = dispatch;
    fireEvent(window, new Event('pagehide'));
    await wait(0);
    expect(host.sent).toEqual([save('Precious'), save('Precious')]);
    expect(text.value).toBe('Precious');
  });

  it('typing goes on while a save is on its way', async () => {
    let answer!: () => void;
    const { host, change } = note();
    vi.useFakeTimers();
    host.dispatch = (command) => {
      host.sent.push(command);
      return new Promise((resolve) => { answer = () => resolve({ notices: [] }); });
    };
    const text = field('Ideas');
    focus(text);
    type(text, 'a');
    await wait(400);
    type(text, 'ab');
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'a' }); });
    await act(async () => answer());
    expect(text.value).toBe('ab');
    blur(text);
    await act(async () => answer());
    expect(text.value).toBe('ab'); // the new state is not here yet
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'ab' }); });
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'remote' }); });
    expect(text.value).toBe('remote');
    expect(host.sent).toEqual([save('a'), save('ab')]);
  });

  it('is plain text of at most 20,000 characters', () => {
    const { host } = note('<b>bold</b>');
    expect(field('Ideas').value).toBe('<b>bold</b>');
    expect(field('Ideas').tagName).toBe('TEXTAREA');
    expect(field('Ideas').maxLength).toBe(20_000);
    expect(host.sent).toEqual([]);
  });
});

describe('a to-do list', () => {
  const list = (...items: string[]) => open((s) => { addTodo(s, 'Chores', items); });
  const add = () => field('Add to Chores');
  const itemFields = () => inPanel('Chores').queryAllByRole<HTMLTextAreaElement>('textbox', { name: 'To-do' });
  const texts = () => itemFields().map((t) => t.value);
  const box = (text: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: text });
  const stored = (w: { items: { text: string; done: boolean }[] }) => w.items.map((i) => (i.done ? `x ${i.text}` : i.text));

  it('todo adds with Enter, toggles, deletes and keeps order', async () => {
    const { user, host, widget } = list('Dishes', 'x Laundry');
    expect(texts()).toEqual(['Dishes', 'Laundry']);
    await user.type(add(), '  Mua sữa {Enter}');
    expect(document.activeElement).toBe(add());
    expect(add().value).toBe('');
    await user.type(add(), '   {Enter}'); // nothing
    expect(texts()).toEqual(['Dishes', 'Laundry', 'Mua sữa']);
    await user.click(box('Dishes'));
    expect(texts()).toEqual(['Dishes', 'Laundry', 'Mua sữa']); // done items stay in place
    expect(box('Dishes').checked).toBe(true);
    expect(box('Dishes').closest('li')!.dataset.done).toBe('true');
    await user.click(box('Laundry'));
    expect(stored(widget<'todo'>('Chores'))).toEqual(['x Dishes', 'Laundry', 'Mua sữa']);
    await user.click(button('Delete Laundry'));
    expect(texts()).toEqual(['Dishes', 'Mua sữa']);
    expect(stored(widget<'todo'>('Chores'))).toEqual(['x Dishes', 'Mua sữa']);
    expect(host.sent.every((c) => c.type === 'updateWidget')).toBe(true);
    const ids = widget<'todo'>('Chores').items.map((i) => i.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('items are edited in place; Backspace in an empty one removes it', async () => {
    const { user, widget } = list('One', 'Two');
    const [one, two] = itemFields();
    await user.type(two!, ' more');
    blur(two!);
    expect(stored(widget<'todo'>('Chores'))).toEqual(['One', 'Two more']);
    await user.clear(two!);
    await user.keyboard('{Backspace}');
    expect(texts()).toEqual(['One']);
    expect(stored(widget<'todo'>('Chores'))).toEqual(['One']);
    expect(document.activeElement).toBe(one);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(add());
    await user.clear(one!);
    await user.keyboard('{Backspace}');
    expect(texts()).toEqual([]);
    expect(document.activeElement).toBe(add());
    expect(stored(widget<'todo'>('Chores'))).toEqual([]);
  });

  it('an item that is left empty goes away', async () => {
    const { user, widget } = list('One', 'Two');
    await user.clear(itemFields()[0]!);
    await user.tab();
    expect(stored(widget<'todo'>('Chores'))).toEqual(['Two']);
  });

  it('quick changes all count, before the first has come back', async () => {
    const commands: Command[] = [];
    const { user, host } = open((s) => { addTodo(s, 'Chores', ['One']); }, (h) => {
      h.dispatch = async (c) => { commands.push(c); return { notices: [] }; }; // no new state yet
    });
    await user.type(add(), 'Two{Enter}Three{Enter}');
    await user.click(box('One'));
    expect(texts()).toEqual(['One', 'Two', 'Three']);
    expect(commands.at(-1)).toMatchObject({
      type: 'updateWidget', id: 'Chores',
      patch: { items: [{ text: 'One', done: true }, { text: 'Two', done: false }, { text: 'Three', done: false }] },
    });
    expect(host.getState().widgets.Chores).toMatchObject({ items: [{ text: 'One' }] });
  });

  it('what was typed is added when the field is left, and when the page goes away; Escape drops it', async () => {
    const { user, widget } = list();
    await user.type(add(), 'First');
    blur(add());
    expect(stored(widget<'todo'>('Chores'))).toEqual(['First']);
    await user.type(add(), 'Second');
    fireEvent(window, new Event('pagehide'));
    expect(stored(widget<'todo'>('Chores'))).toEqual(['First', 'Second']);
    await user.type(add(), 'Third{Escape}');
    blur(add());
    expect(stored(widget<'todo'>('Chores'))).toEqual(['First', 'Second']);
  });

  it('an item that is being edited is saved when the workspace is switched', async () => {
    const { widget } = open((s) => { addTodo(s, 'Chores', ['One']); addWorkspace(s, 'w2', 'Side'); });
    type(itemFields()[0]!, 'One more');
    fireEvent.click(button('Side'));
    expect(stored(widget<'todo'>('Chores'))).toEqual(['One more']);
  });
});

describe('links', () => {
  const list = (...ids: string[]) => open((s) => { addLinks(s, 'Daily', ids); });

  it('are added by address or by words, with the host for a title unless one is given', async () => {
    const { user, host } = list();
    await user.click(button('Add a link to Daily'));
    expect(document.activeElement).toBe(field('Address'));
    await user.type(field('Address'), 'example.com/a{Enter}');
    expect(host.sent.pop()).toEqual({
      type: 'addLinks', widgetId: 'Daily', index: 0, links: [{ url: 'https://example.com/a', title: 'example.com' }],
    });
    expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull();
    await user.click(button('Add a link to Daily'));
    await user.type(field('Address'), 'phở bò');
    await user.type(field('Title'), '  Ngon ');
    await user.click(button('Save'));
    expect(host.sent.pop()).toEqual({
      type: 'addLinks', widgetId: 'Daily', index: 1,
      links: [{ url: 'https://www.google.com/search?q=ph%E1%BB%9F%20b%C3%B2', title: 'Ngon' }],
    });
    await user.click(button('Add a link to Daily'));
    await user.click(button('Save')); // nothing typed
    expect(document.activeElement).toBe(field('Address'));
    await user.keyboard('x{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull();
    expect(host.sent).toEqual([]);
  });

  it('are edited and removed', async () => {
    const { user, host, widget } = list('one', 'two');
    fireEvent.contextMenu(links()[0]!);
    expect(menuItems()).toEqual(['Open', 'Edit', 'Remove']);
    await user.click(item('Edit'));
    expect(field('Address').value).toBe('https://one.example.com/');
    expect(field('Title').value).toBe('Link one');
    await user.clear(field('Address'));
    await user.type(field('Address'), 'javascript:alert(1)');
    await user.clear(field('Title'));
    await user.keyboard('{Enter}');
    expect(widget<'links'>('Daily').links[0]).toEqual({
      id: 'one', url: 'https://www.google.com/search?q=javascript%3Aalert(1)', title: 'www.google.com',
    });
    expect(linkIds()).toEqual(['one', 'two']);
    await user.click(button('Remove Link two'));
    expect(host.sent.at(-1)).toEqual({ type: 'deleteLink', widgetId: 'Daily', linkId: 'two' });
    fireEvent.contextMenu(links()[0]!);
    await user.click(item('Remove'));
    expect(linkIds()).toEqual([]);
    expect(host.sent.some((c) => c.type === 'openUrl' || c.type === 'openTab')).toBe(false);
  });

  it('the menu opens one; a title that is missing is the host', async () => {
    const { user, host } = open((s) => { addLinks(s, 'Daily', ['one']).links[0]!.title = ''; });
    expect(links()[0]!.textContent).toBe('one.example.com');
    fireEvent.contextMenu(links()[0]!);
    await user.click(item('Open'));
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://one.example.com/' }]);
  });

  it.each(['list', 'grid', 'text', 'icon'] as const)('are drawn as the tiles of a group are: %s', (layout) => {
    open((s) => { addLinks(s, 'Daily', ['one']).view = { layout, size: 'S' }; });
    expect({ ...inPanel('Daily').getByRole('list').dataset }).toMatchObject({ layout, size: 'S' });
    const one = button('Link one');
    expect(one.querySelectorAll('img')).toHaveLength(layout === 'text' ? 0 : 1);
    expect(one.querySelector('.visually-hidden') !== null).toBe(layout === 'icon');
  });
});

describe('every widget', () => {
  const three = (s: AppState) => {
    addLinks(s, 'Daily', ['one']);
    addNote(s, 'Ideas', 'text');
    addTodo(s, 'Chores', ['Dishes']);
  };

  it('links, notes and todos collapse and change view', async () => {
    const { user, host, widget } = open(three);
    for (const id of ['Daily', 'Ideas', 'Chores']) {
      await user.click(button(`Collapse ${id}`));
      expect(host.sent.pop()).toEqual({ type: 'updateWidget', id, patch: { collapsed: true } });
      expect(inPanel(id).queryAllByRole('textbox')).toEqual([]);
      await user.click(button(`Expand ${id}`));
      expect(widget(id).collapsed).toBe(false);
    }
    expect(linkIds()).toEqual(['one']);
    await user.click(button('View of Daily'));
    expect(menuItems()).toEqual(['List', 'Icon grid', 'Text only', 'Icon only', 'Small', 'Medium', 'Large']);
    await user.click(item('Icon grid'));
    expect(widget<'links'>('Daily').view).toEqual({ layout: 'grid', size: 'M' });
    await user.click(button('View of Daily'));
    await user.click(item('Large'));
    expect(widget<'links'>('Daily').view).toEqual({ layout: 'grid', size: 'L' });
    // Notes and to-dos have no tiles: their view is being collapsed or not.
    expect(screen.queryByRole('button', { name: 'View of Ideas' })).toBeNull();
  });

  it('is renamed in place, from the menu or by a double click', async () => {
    const { user, host } = open(three);
    await user.dblClick(screen.getByRole('heading', { name: 'Ideas' }));
    await user.keyboard('Ý tưởng{Enter}');
    expect(host.sent).toEqual([{ type: 'updateWidget', id: 'Ideas', patch: { title: 'Ý tưởng' } }]);
    fireEvent.contextMenu(panel('Daily').querySelector('.panel-header')!);
    await user.click(item('Rename'));
    await user.clear(field('Widget name'));
    await user.keyboard('   {Enter}'); // keeps its name
    expect(host.sent).toHaveLength(1);
    expect(panel('Daily')).toBeTruthy();
  });

  it('a right click in a field is the browser\'s own', () => {
    open(three);
    expect(fireEvent.contextMenu(field('Ideas'))).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Collapse all counts widgets on the tab board', async () => {
    const s = baseState();
    addNote(s, 'Scratch', '', { board: 'tabs' });
    const { user, host } = renderApp(s);
    await user.click(button('Collapse all'));
    expect(host.getState().widgets.Scratch!.collapsed).toBe(true);
    await user.click(button('Expand Scratch'));
    expect(button('Collapse all')).toBeTruthy();
  });

  it('unsaved text is saved before a drag moves the widget', async () => {
    const { host, widget } = open(three);
    focus(field('Ideas'));
    type(field('Ideas'), 'Dragged');
    await pick(screen.getByRole('heading', { name: 'Ideas' }));
    expect(host.sent).toEqual([{ type: 'updateWidget', id: 'Ideas', patch: { text: 'Dragged' } }]);
    await moveTo(document.querySelector('[data-board="tabs"] > [data-column="2"]'));
    await release();
    expect(host.sent[1]).toMatchObject({ type: 'movePanel', panel: { kind: 'note', id: 'Ideas' }, board: 'tabs' });
    expect(document.querySelector('[data-board="tabs"]')!.contains(panel('Ideas'))).toBe(true);
    expect(field('Ideas').value).toBe('Dragged');
    expect(widget<'note'>('Ideas').text).toBe('Dragged');
  });

  it('a link that is being written is added before its widget is dragged', async () => {
    const { user, host } = open(three);
    await user.click(button('Add a link to Daily'));
    await user.type(field('Address'), 'example.com');
    await pick(screen.getByRole('heading', { name: 'Daily' }));
    expect(host.sent).toEqual([{
      type: 'addLinks', widgetId: 'Daily', index: 1, links: [{ url: 'https://example.com', title: 'example.com' }],
    }]);
    await release();
  });
});
