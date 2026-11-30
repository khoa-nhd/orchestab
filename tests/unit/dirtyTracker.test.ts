// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { trackDirty } from '../../src/extension/dirtyTracker';

let sent: unknown[] = [];
let stop: () => void;
const type = (el: Element, init: InputEventInit = {}) => el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, ...init }));

function html(markup: string): Element {
  document.body.innerHTML = markup;
  return document.body.firstElementChild!;
}

beforeEach(() => {
  sent = [];
  stop = trackDirty(document, (m) => { sent.push(m); });
});
afterEach(() => stop());

describe('dirtyTracker', () => {
  it('dirtyTracker message contains exactly type and value', () => {
    const el = html('<textarea></textarea>') as HTMLTextAreaElement;
    el.value = 'a private draft';
    type(el, { data: 'a private draft' });
    expect(sent).toEqual([{ type: 'dirty', value: true }]);
    expect(Object.keys(sent[0] as object).sort()).toEqual(['type', 'value']);
    expect(JSON.stringify(sent)).not.toContain('draft');
  });

  it('sends true only once until a submit', () => {
    const form = html('<form><input type="text"></form>') as HTMLFormElement;
    const el = form.querySelector('input')!;
    type(el);
    type(el);
    expect(sent).toEqual([{ type: 'dirty', value: true }]);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(sent.at(-1)).toEqual({ type: 'dirty', value: false });
    type(el);
    expect(sent).toEqual([{ type: 'dirty', value: true }, { type: 'dirty', value: false }, { type: 'dirty', value: true }]);
  });

  it.each(['search', 'password', 'checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset'])('ignores input type=%s', (kind) => {
    type(html(`<input type="${kind}">`));
    expect(sent).toEqual([]);
  });

  it.each(['text', 'email', 'url', 'tel', 'number', 'date', ''])('notices input type "%s"', (kind) => {
    type(html(`<input type="${kind}">`));
    expect(sent).toEqual([{ type: 'dirty', value: true }]);
  });

  it('ignores a select and a plain element', () => {
    type(html('<select><option>a</option></select>'));
    type(html('<div></div>'));
    expect(sent).toEqual([]);
  });

  it('notices contenteditable', () => {
    const el = html('<div contenteditable="true"><b>x</b></div>') as HTMLElement;
    Object.defineProperty(el, 'isContentEditable', { value: true }); // jsdom does not implement it
    type(el);
    expect(sent).toEqual([{ type: 'dirty', value: true }]);
  });

  it('notices a field inside an open shadow root', () => {
    const root = html('<div></div>').attachShadow({ mode: 'open' });
    root.innerHTML = '<textarea></textarea>';
    type(root.firstElementChild!);
    expect(sent).toEqual([{ type: 'dirty', value: true }]);
  });

  it('sends true again on the first input after the address changed', () => {
    const el = html('<textarea></textarea>');
    type(el);
    history.pushState(null, '', '#two');
    expect(sent).toHaveLength(1);
    type(el);
    type(el);
    expect(sent).toEqual([{ type: 'dirty', value: true }, { type: 'dirty', value: true }]);
    history.pushState(null, '', '#three');
    type(html('<div></div>')); // nothing that can be unsaved
    expect(sent).toHaveLength(2);
  });

  it('sends true again when the page comes back from the back/forward cache with unsaved text', () => {
    const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
    show(true);
    expect(sent).toEqual([]);
    type(html('<textarea></textarea>'));
    show(false);
    expect(sent).toHaveLength(1);
    show(true);
    expect(sent).toEqual([{ type: 'dirty', value: true }, { type: 'dirty', value: true }]);
    document.dispatchEvent(new Event('submit'));
    show(true);
    expect(sent).toHaveLength(3);
    expect(sent.at(-1)).toEqual({ type: 'dirty', value: false });
    type(html('<textarea></textarea>'));
    stop();
    show(true);
    expect(sent).toHaveLength(4);
  });

  it('survives a send that throws after the extension was reloaded', () => {
    stop();
    stop = trackDirty(document, () => { throw new Error('Extension context invalidated.'); });
    const el = html('<textarea></textarea>');
    const errors: unknown[] = [];
    const listen = (e: ErrorEvent) => { errors.push(e.error); };
    window.addEventListener('error', listen);
    type(el);
    window.removeEventListener('error', listen);
    expect(errors).toEqual([]);
  });
});
