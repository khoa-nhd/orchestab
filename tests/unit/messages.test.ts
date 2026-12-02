import { describe, expect, it, vi } from 'vitest';
import type { Engine } from '../../src/extension/engine';
import { handleMessage, type Sender } from '../../src/extension/messages';

const self = { id: 'orchestab', origin: 'chrome-extension://orchestab' };
const page: Sender = { id: 'orchestab', url: 'chrome-extension://orchestab/app.html', tab: { id: 3, windowId: 1 } };
const site: Sender = { id: 'orchestab', url: 'https://site.test/app.html', tab: { id: 7, windowId: 1 } };

function setup() {
  const engine = {
    dispatch: vi.fn(async () => ({ notices: ['hi'] })), setDirty: vi.fn(async () => {}), undoImport: vi.fn(async () => ({ notices: [] })),
  };
  return { engine, send: (m: unknown, s: Sender) => handleMessage(engine as unknown as Engine, m, s, self) };
}
const command = { type: 'openTab', tabId: 'a' };

describe('messages', () => {
  it('dispatches a command from an own page, with the sending tab and the mode of the page', async () => {
    const { engine, send } = setup();
    expect(await send({ type: 'dispatch', command }, page)).toEqual({ notices: ['hi'] });
    expect(engine.dispatch).toHaveBeenLastCalledWith(command, { chromeTabId: 3, windowId: 1, mode: 'app' });
    await send({ type: 'dispatch', command }, { ...page, url: 'chrome-extension://orchestab/newtab.html?x#y' });
    expect(engine.dispatch).toHaveBeenLastCalledWith(command, { chromeTabId: 3, windowId: 1, mode: 'newtab' });
  });

  it.each([
    ['a content script', site],
    ['another extension', { ...page, id: 'evil' }],
    ['another extension page', { ...page, url: 'chrome-extension://orchestab.evil/app.html' }],
    ['a site with our address in its path', { ...page, url: 'https://x.test/chrome-extension://orchestab/app.html' }],
    ['an unknown page', { ...page, url: 'chrome-extension://orchestab/other.html' }],
    ['a sender without an address', { id: 'orchestab' }],
  ] as [string, Sender][])('refuses a command from %s', (_name, sender) => {
    const { engine, send } = setup();
    expect(send({ type: 'dispatch', command }, sender)).toBeUndefined();
    expect(engine.dispatch).not.toHaveBeenCalled();
  });

  it.each([[null], ['dispatch'], [{ type: 'other' }], [{ type: 'dispatch' }], [{ type: 'dispatch', command: null }],
    [{ type: 'dispatch', command: { type: 'nope' } }], [{ type: 'dispatch', command: { type: 'toString' } }]])('ignores %j', (m) => {
    const { engine, send } = setup();
    expect(send(m, page)).toBeUndefined();
    expect(engine.dispatch).not.toHaveBeenCalled();
  });

  it('takes a dirty flag from a content script for its own tab only, and only a boolean', async () => {
    const { engine, send } = setup();
    await send({ type: 'dirty', value: true, tabId: 99 }, site);
    expect(engine.setDirty.mock.calls).toEqual([[7, true]]);
    expect(send({ type: 'dirty', value: 'yes' }, site)).toBeUndefined();
    expect(send({ type: 'dirty', value: true }, { ...site, id: 'evil' })).toBeUndefined();
    expect(send({ type: 'dirty', value: true }, { id: 'orchestab' })).toBeUndefined();
    expect(engine.setDirty).toHaveBeenCalledTimes(1);
  });

  it('undoes an import for an own page only', async () => {
    const { engine, send } = setup();
    expect(await send({ type: 'undoImport' }, page)).toEqual({ notices: [] });
    expect(send({ type: 'undoImport' }, site)).toBeUndefined();
    expect(send({ type: 'undoImport' }, { ...page, id: 'evil' })).toBeUndefined();
    expect(engine.undoImport).toHaveBeenCalledTimes(1);
  });
});
