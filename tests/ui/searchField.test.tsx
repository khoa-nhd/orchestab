import { act, fireEvent, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AppState } from '../../src/core/types';
import { addGroup, addNote, addTab, baseState } from './fakeHost';
import { renderApp, tile } from './render';

function filled(): AppState {
  const s = baseState();
  addGroup(s, 'g1', { title: 'Reading' });
  for (let i = 1; i <= 10; i++) addTab(s, 'g1', `c${i}`, { title: `Cats ${i}`, lastActiveAt: 20 - i });
  addNote(s, 'Scratch', '', { board: 'tabs', column: 1 });
  return s;
}

const field = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Search Google or type a URL' });
const dropdown = () => screen.queryByRole('listbox', { name: 'Suggestions' });
const rows = () => [...dropdown()!.querySelectorAll('[role="option"]')].map((o) => o.querySelector('.palette-title')!.textContent);
const palette = () => screen.queryByRole('dialog', { name: 'Search' });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const key = (name: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...init });

describe('the start-page search field', () => {
  it('the field is on the page with placeholder "Search Google or type a URL" and no dropdown until typed', () => {
    renderApp(filled());
    expect(field().placeholder).toBe('Search Google or type a URL');
    expect(field().getAttribute('aria-expanded')).toBe('false');
    expect(dropdown()).toBeNull();
    act(() => field().focus());
    expect(dropdown()).toBeNull();
    type('   ');
    expect(dropdown()).toBeNull();
    type('cats');
    expect(dropdown()).not.toBeNull();
    expect(field().getAttribute('aria-expanded')).toBe('true');
  });

  it('typing shows at most 8 rows below the field; Enter runs the marked row', () => {
    const { host } = renderApp(filled());
    act(() => field().focus());
    type('cats');
    expect(rows()).toHaveLength(8);
    expect(rows()).toContain('Search Google for “cats”');
    expect(dropdown()!.querySelectorAll('.palette-option')).toHaveLength(8); // the palette's rows
    key('Enter'); // nothing completes the text: Enter searches Google
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://www.google.com/search?q=cats' }]);
    expect(field().value).toBe(''); // cleared and closed
    expect(dropdown()).toBeNull();
  });

  it('a click on a row runs it, and the field keeps the focus until then', async () => {
    const { host, user } = renderApp(filled());
    await user.click(field());
    type('cats');
    const web = [...dropdown()!.querySelectorAll('[role="option"]')].find((o) => o.textContent!.includes('Search Google'))!;
    expect(fireEvent.mouseDown(web)).toBe(false);
    await user.click(web);
    expect(host.sent).toEqual([{ type: 'openUrl', url: 'https://www.google.com/search?q=cats' }]);
    expect(field().value).toBe('');
    expect(dropdown()).toBeNull();
  });

  it('"/" outside text fields focuses the field; inside a note it types "/"', async () => {
    const { user } = renderApp(filled());
    expect(key('/')).toBe(false); // not typed into the field
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('');
    const note = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Scratch' });
    await user.click(note);
    await user.keyboard('/');
    expect(document.activeElement).toBe(note);
    expect(note.value).toBe('/');
    act(() => note.blur());
    fireEvent.contextMenu(tile('c1')); // a menu is open
    expect(key('/')).toBe(true);
    expect(document.activeElement).not.toBe(field());
  });

  it('Escape closes the dropdown and keeps the text; a second Escape clears it', () => {
    renderApp(filled());
    fireEvent.click(tile('c1'), { ctrlKey: true });
    const selected = () => document.querySelectorAll('[data-selected]').length;
    expect(selected()).toBe(1);
    act(() => field().focus());
    type('cats');
    key('Escape');
    expect(dropdown()).toBeNull();
    expect(field().value).toBe('cats');
    type('catsx'); // typing opens it again
    expect(dropdown()).not.toBeNull();
    key('Escape');
    key('Escape');
    expect(field().value).toBe('');
    expect(document.activeElement).toBe(field());
    expect(selected()).toBe(1); // the field's Escape is its own
  });

  it('clicking outside closes it and keeps the text', async () => {
    const { user } = renderApp(filled());
    await user.click(field());
    type('cats');
    expect(dropdown()).not.toBeNull();
    await user.click(document.querySelector('main')!);
    expect(dropdown()).toBeNull();
    expect(field().value).toBe('cats');
  });

  it('leaving the field drops the inline completion and keeps what was typed', () => {
    const s = filled();
    addTab(s, 'g1', 'gh', { title: 'GitHub', url: 'https://github.com/' });
    renderApp(s);
    act(() => field().focus());
    type('gi');
    expect(field().value).toBe('github.com/');
    act(() => field().blur());
    expect(field().value).toBe('gi');
    act(() => field().focus());
    expect(field().value).toBe('gi'); // not completed again by coming back
  });

  it('Ctrl+K while typing "gith" opens the palette with "gith" in it', () => {
    renderApp(filled());
    act(() => field().focus());
    type('gith');
    expect(fireEvent.keyDown(field(), { key: 'k', code: 'KeyK', ctrlKey: true })).toBe(false);
    expect(palette()).not.toBeNull();
    expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Search' }).value).toBe('gith');
    expect(dropdown()).toBeNull();
    expect(field().value).toBe('gith');
    key('Escape');
    expect(palette()).toBeNull();
    act(() => field().focus());
    type('');
    key('k', { ctrlKey: true }); // an empty field: the palette as always
    expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Search' }).value).toBe('');
  });

  it('Frequent open pushes the field down (Frequent renders before the field in the DOM)', () => {
    renderApp(filled());
    const frequent = document.getElementById('frequent')!;
    const box = field().closest('.search-field')!;
    const board = document.querySelector('[data-board="tabs"]')!;
    expect(frequent.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const css = readFileSync('src/ui/search/search.css', 'utf8');
    expect(css).toContain('min(640px, 100% - 32px)');
  });

  it('the shortcut list in Settings names "/"', async () => {
    const { user } = renderApp(filled());
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('dialog', { name: 'Settings' });
    expect(screen.getByText('/', { selector: 'kbd' })).toBeTruthy();
  });
});
