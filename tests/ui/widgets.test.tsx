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
    host.dispatch = async (command) => { host.sent.push(command); return { notices: [], refused: true }; };
    type(text, 'Precious');
    await wait(400);
    expect(host.sent).toEqual([save('Precious')]);
    expect(screen.getByText('That could not be saved. Please try again.')).toBeTruthy();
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

  it('an unrelated notice does not mean that it was not saved', async () => {
    const { host } = note();
    vi.useFakeTimers();
    host.answer = ["Chrome's tabs couldn't be read"];
    type(field('Ideas'), 'New');
    await wait(400);
    fireEvent(window, new Event('pagehide'));
    expect(host.sent).toEqual([save('New')]);
  });

  it('what could not be saved is there again when the workspace is shown again, and is saved then', async () => {
    const { host, widget } = note();
    const { dispatch } = host;
    host.dispatch = async (command) => (command.type === 'updateWidget' ? { notices: [], refused: true } : dispatch(command));
    type(field('Ideas'), 'Precious');
    await act(async () => { fireEvent.click(button('Side')); });
    await act(async () => { fireEvent.click(button('Main')); });
    expect(field('Ideas').value).toBe('Precious');
    expect(widget<'note'>('Ideas').text).toBe('Old');
    host.dispatch = dispatch;
    await act(async () => { fireEvent(window, new Event('pagehide')); });
    expect(widget<'note'>('Ideas').text).toBe('Precious');
    expect(field('Ideas').value).toBe('Precious');
  });

  it('remounted before its save has come back, it goes on from what was typed', async () => {
    const { host, change } = note();
    const { dispatch } = host;
    const saves: Command[] = [];
    host.dispatch = async (command) => {
      if (command.type !== 'updateWidget') return dispatch(command);
      saves.push(command);
      return { notices: [] }; // the new state takes its time
    };
    type(field('Ideas'), 'Typed');
    await act(async () => { fireEvent.click(button('Side')); });
    await act(async () => { fireEvent.click(button('Main')); });
    focus(field('Ideas'));
    expect(field('Ideas').value).toBe('Typed');
    type(field('Ideas'), 'Typed on');
    change((s) => { Object.assign(s.widgets.Ideas!, { text: 'Typed' }); }); // and here it is
    expect(field('Ideas').value).toBe('Typed on');
    await act(async () => { field('Ideas').blur(); });
    expect(saves).toEqual([save('Typed'), save('Typed on')]);
  });

  it('a draft of a widget that is gone is not sent', async () => {
    const { host, change } = note();
    vi.useFakeTimers();
    type(field('Ideas'), 'Late');
    change((s) => { delete s.widgets.Ideas; s.workspaces.w1!.boards.frequent[0] = []; });
    await wait(1000);
    fireEvent(window, new Event('pagehide'));
    expect(host.sent).toEqual([]);
  });

  it('unsaved text counts: deleting the note asks first', async () => {
    const { host, user } = note('');
    host.dispatch = async (command) => { host.sent.push(command); return { notices: [], refused: true }; };
    type(field('Ideas'), 'Unsaved');
    await user.click(button('Options of Ideas'));
    await user.click(item('Delete'));
    expect(screen.getByRole('dialog').textContent).toContain('Delete “Ideas”?');
    expect(host.sent.some((c) => c.type === 'deleteWidget')).toBe(false);
  });

  it('says so when a paste does not fit', () => {
    note('x'.repeat(19_990));
    const paste = (text: string) => fireEvent.paste(field('Ideas'), { clipboardData: { getData: () => text } });
    const message = 'A note holds 20,000 characters. The rest of what you pasted was left out.';
    field('Ideas').setSelectionRange(0, 0);
    paste('0123456789');
    paste('01234\r\n6789'); // a line break is one character
    field('Ideas').setSelectionRange(0, 5);
    paste('0123456789abcde'); // it replaces five
    expect(screen.queryByText(message)).toBeNull();
    paste('0123456789abcdef');
    expect(screen.getByText(message)).toBeTruthy();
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

  it('what could not be saved is there after a workspace switch, and counts when it is deleted', async () => {
    const { host, user } = open((s) => { addTodo(s, 'Chores', []); addWorkspace(s, 'w2', 'Side'); });
    const { dispatch } = host;
    host.dispatch = async (command) => (command.type === 'updateWidget' ? { notices: [], refused: true } : dispatch(command));
    await user.type(add(), 'Precious');
    await user.click(button('Side'));
    await user.click(button('Main'));
    expect(texts()).toEqual(['Precious']);
    await user.click(button('Options of Chores'));
    await user.click(item('Delete'));
    expect(screen.getByRole('dialog').textContent).toContain('1 item');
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

  describe('a form', () => {
    const withSide = () => open((s) => { addLinks(s, 'Daily', ['one']); addWorkspace(s, 'w2', 'Side'); });
    const write = async (user: ReturnType<typeof withSide>['user']) => {
      await user.click(button('Add a link to Daily'));
      await user.type(field('Address'), 'example.com');
      await user.type(field('Title'), 'Mine');
    };
    const written = () => [field('Address').value, field('Title').value];
    const there = async () => {
      fireEvent.click(button('Side'));
      await act(async () => {});
      fireEvent.click(button('Main'));
      await act(async () => {});
    };

    it.each([
      ['a workspace switch', there],
      ['being collapsed', async () => {
        fireEvent.click(button('Collapse Daily'));
        await act(async () => {});
        fireEvent.click(button('Expand Daily'));
        await act(async () => {});
      }],
      ['Frequent being closed', async () => {
        toggleFrequent();
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 300); }); });
        expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull();
        toggleFrequent();
      }],
    ])('keeps what is written through %s, and does not take the focus', async (_what, leave) => {
      const { user } = withSide();
      await write(user);
      await leave();
      expect(written()).toEqual(['example.com', 'Mine']);
      expect(document.activeElement).not.toBe(field('Address'));
    });

    it('keeps what is written through a reload', async () => {
      const first = withSide();
      await write(first.user);
      first.unmount();
      withSide();
      expect(written()).toEqual(['example.com', 'Mine']);
    });

    it('that was not written in goes away with its widget', async () => {
      const { user } = withSide();
      await user.click(button('Add a link to Daily'));
      await there();
      expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull();
    });

    it('stays open until the link is there', async () => {
      const { user, host } = withSide();
      let answer!: (answer: { notices: string[]; refused?: true }) => void;
      host.dispatch = (command) => {
        host.sent.push(command);
        return new Promise((resolve) => { answer = resolve; });
      };
      await write(user);
      await user.click(button('Save'));
      await user.click(button('Save'));
      expect(host.sent).toHaveLength(1);
      expect(written()).toEqual(['example.com', 'Mine']);
      await act(async () => answer({ notices: [], refused: true }));
      expect(written()).toEqual(['example.com', 'Mine']);
      expect(screen.getByText('That could not be saved. Please try again.')).toBeTruthy();
      await user.click(button('Save'));
      await act(async () => answer({ notices: ['Something else'] }));
      expect(host.sent).toHaveLength(2);
      expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull();
    });

    it('with a title but no address survives a drag of its widget', async () => {
      const { user, host } = withSide();
      await user.click(button('Add a link to Daily'));
      await user.type(field('Title'), 'Mine');
      await pick(screen.getByRole('heading', { name: 'Daily' }));
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return new DOMRect(this.hasAttribute('data-column') && this.dataset.column !== '1' ? 500 : 0, 0, 100, 100);
      });
      await moveTo(document.querySelector('[data-board="frequent"] > [data-column="1"]'));
      await release();
      expect(host.sent).toMatchObject([{ type: 'movePanel', column: 1 }]);
      expect(written()).toEqual(['', 'Mine']);
    });

    it('of a link is kept too, beside the one for a new link; of a link that is gone it adds one', async () => {
      const { user, host, change } = withSide();
      await write(user);
      fireEvent.contextMenu(links()[0]!);
      await user.click(item('Edit'));
      await user.type(screen.getAllByRole('textbox', { name: 'Title' })[0]!, ' more');
      await there();
      const titles = () => screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Title' }).map((t) => t.value);
      expect(titles()).toEqual(['Link one more', 'Mine']);
      change((s) => { const w = s.widgets.Daily!; if (w.kind === 'links') w.links = []; });
      expect(titles().sort()).toEqual(['Link one more', 'Mine']);
      await act(async () => { fireEvent.submit(screen.getByRole('form', { name: 'Edit link' })); });
      expect(host.sent.at(-1)).toEqual({
        type: 'addLinks', widgetId: 'Daily', index: 0, links: [{ url: 'https://one.example.com/', title: 'Link one more' }],
      });
      expect(titles()).toEqual(['Mine']);
    });

    it('that is open counts: deleting its widget asks first, and takes it along', async () => {
      const { user, host } = open((s) => { addLinks(s, 'Daily', []); });
      await write(user);
      await user.click(button('Options of Daily'));
      await user.click(item('Delete'));
      expect(screen.getByRole('dialog').textContent).toContain('a link that is not saved yet');
      expect(host.sent).toEqual([]);
      await user.click(button('Delete'));
      expect(host.sent).toEqual([{ type: 'deleteWidget', id: 'Daily' }]);
      expect(sessionStorage.length).toBe(0);
    });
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
