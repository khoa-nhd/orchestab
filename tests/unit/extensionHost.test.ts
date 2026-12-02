import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../../src/core/defaults';
import { ExtensionHost } from '../../src/host/ExtensionHost';

function host(sendMessage: () => Promise<unknown>) {
  let k = 0;
  const state = createInitialState({ now: 0, newId: () => `id${++k}` });
  vi.stubGlobal('location', { pathname: '/app.html' });
  vi.stubGlobal('chrome', {
    storage: { local: { get: async () => ({ state }), onChanged: { addListener: () => {} } } },
    windows: { getCurrent: async () => ({ id: 1 }) },
    runtime: { sendMessage },
  });
  return new ExtensionHost();
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('ExtensionHost on a New Tab page with the override off', () => {
  function newTabHost(current: { id?: number } | undefined) {
    let k = 0;
    const state = createInitialState({ now: 0, newId: () => `id${++k}` });
    state.settings.overrideNewTab = false;
    const update = vi.fn(async () => ({}));
    vi.stubGlobal('location', { pathname: '/newtab.html' });
    vi.stubGlobal('chrome', {
      storage: { local: { get: async () => ({ state }), onChanged: { addListener: () => {} } } },
      windows: { getCurrent: async () => ({ id: 1 }) },
      tabs: { getCurrent: async () => current, update },
      runtime: { sendMessage: async () => undefined },
    });
    const made = new ExtensionHost();
    return { made, update };
  }

  it('sends this page to Chrome\'s New Tab page, even from a background tab', async () => {
    const { update } = newTabHost({ id: 7 });
    await vi.waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(7, { url: 'chrome://new-tab-page' });
  });

  it('leaves every tab alone when this page is not in a tab', async () => {
    const { made, update } = newTabHost(undefined);
    await made.ready;
    expect(update).not.toHaveBeenCalled();
  });
});

describe('ExtensionHost.dispatch', () => {
  const command = { type: 'updateWidget', id: 'n', patch: { text: 'x' } } as const;

  it('passes on what the worker answers', async () => {
    expect(await host(async () => ({ notices: ['hi'] })).dispatch(command)).toEqual({ notices: ['hi'] });
    expect(await host(async () => ({ notices: [], refused: true })).dispatch(command)).toEqual({ notices: [], refused: true });
  });

  it.each([
    ['nothing', async () => undefined], ['something else', async () => 5], ['an error', async () => { throw new Error('gone'); }],
  ])('does not take %s for a success', async (_what, send) => {
    const answer = await host(send).dispatch(command);
    expect(answer.refused).toBe(true);
    expect(answer.notices).toHaveLength(1);
  });
});
