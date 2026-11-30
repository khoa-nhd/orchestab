import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState, Command } from '../../src/core/types';
import { optimistic } from '../../src/ui/optimistic';
import { addGroup, addWorkspace, baseState, fakeHost } from './fakeHost';
import { renderApp } from './render';

const MOVE: Command = { type: 'moveGroupToWorkspace', id: 'g', workspaceId: 'w2' };
const PLACE: Command = { type: 'movePanel', workspaceId: 'w2', panel: { kind: 'group', id: 'g' }, board: 'tabs', column: 0, index: 0 };
const place = (s: AppState) => s.workspaces.w2!.boards.tabs.findIndex((c) => c.some((p) => p.id === 'g'));

/** A host that answers, and whose state changes, when told to. */
function slow() {
  const s = baseState();
  addWorkspace(s, 'w2', 'Side');
  addGroup(s, 'g');
  const host = fakeHost(s);
  const applyNow = host.dispatch;
  const replies: ((notices: string[]) => void)[] = [];
  const sent: Command[] = [];
  host.dispatch = (command) => {
    sent.push(command);
    return new Promise((resolve) => { replies.push((notices) => resolve({ notices })); });
  };
  const shown = optimistic(host);
  const seen: number[] = [];
  shown.subscribe(() => seen.push(place(shown.getState())));
  const answer = async (...notices: string[]) => {
    replies.shift()!(notices);
    await new Promise((resolve) => { setTimeout(resolve); });
  };
  return { host, shown, seen, sent, answer, take: (c: Command) => { void applyNow(c); } };
}

afterEach(() => { vi.useRealTimers(); });

describe('a drop of two commands', () => {
  it('sends the second only after the first went well, and never shows the state between them', async () => {
    const { shown, seen, sent, answer, take } = slow();
    const done = shown.expect([MOVE, PLACE]);
    expect(sent).toEqual([MOVE]);
    take(MOVE);
    expect(place(shown.getState())).toBe(0);
    await answer();
    expect(sent).toEqual([MOVE, PLACE]);
    take(PLACE);
    await answer();
    expect(await done).toEqual({ notices: [] });
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([0]));
  });

  it('waits for the state of the second, when that of the first comes late', async () => {
    const { host, shown, seen, answer, take } = slow();
    void shown.expect([MOVE, PLACE]);
    await answer();
    take(MOVE);
    await answer();
    expect(place(host.getState())).not.toBe(0); // the host is not there yet
    expect(place(shown.getState())).toBe(0);
    take(PLACE);
    expect(shown.getState()).toBe(host.getState());
    expect(new Set(seen)).toEqual(new Set([0]));
  });

  it('does not send the second when the first is answered with notices, and takes the expected state back', async () => {
    const { host, shown, sent, answer } = slow();
    const done = shown.expect([MOVE, PLACE]);
    await answer('Could not');
    expect(await done).toEqual({ notices: ['Could not'] });
    expect(sent).toEqual([MOVE]);
    expect(shown.getState()).toBe(host.getState());
  });

  it('ends after 1.5 s in any case', async () => {
    const { host, shown, take } = slow();
    vi.useFakeTimers();
    void shown.expect([MOVE, PLACE]);
    take(MOVE);
    vi.advanceTimersByTime(1_500);
    expect(shown.getState()).toBe(host.getState());
  });
});

describe('a host that rejects', () => {
  it('a drop is taken back, and the promise rejects', async () => {
    const { host, shown } = slow();
    host.dispatch = () => Promise.reject(new Error('gone'));
    const done = shown.expect([MOVE]);
    expect(place(shown.getState())).not.toBe(-1);
    await expect(done).rejects.toThrow('gone');
    expect(shown.getState()).toBe(host.getState());
  });

  it('a command of the page shows a toast', async () => {
    const s = baseState();
    addWorkspace(s, 'w2', 'Side');
    const { user } = renderApp(s, (host) => { host.dispatch = () => Promise.reject(new Error('gone')); });
    await user.click(screen.getByRole('button', { name: 'Side' }));
    await act(async () => {});
    expect(screen.getByText('That did not work. Please try again.')).toBeTruthy();
  });
});
