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
