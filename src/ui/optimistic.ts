import { apply } from '../core/apply';
import type { AppState, Command, Ctx } from '../core/types';
import type { Host } from '../host/Host';

const PATIENCE = 1_500;

let n = 0;
const ctx = (): Ctx => ({ now: Date.now(), newId: () => `expected-${++n}` });

export interface OptimisticHost extends Host {
  /** Sends commands and shows what they should lead to until the host has its next state, at most for 1.5 s. */
  expect(commands: Command[]): Promise<{ notices: string[] }>;
}

/** The host, with an expected state in front of its own now and then. The host's own is never changed. */
export function optimistic(host: Host): OptimisticHost {
  let expected: AppState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  let unsubscribe: (() => void) | undefined;
  const emit = () => { for (const listener of [...listeners]) listener(); };
  const forget = () => {
    expected = undefined;
    clearTimeout(timer);
  };
  const getState = () => expected ?? host.getState();

  return {
    get capabilities() { return host.capabilities; },
    get currentWindowId() { return host.currentWindowId; },
    get mode() { return host.mode; },
    get ready() { return host.ready; },
    dispatch: (command) => host.dispatch(command),
    faviconUrl: (url, size) => host.faviconUrl(url, size),
    onNotice: (listener) => host.onNotice?.(listener) ?? (() => {}),
    getState,
    subscribe: (listener) => {
      listeners.add(listener);
      unsubscribe ??= host.subscribe(() => {
        forget();
        emit();
      });
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        unsubscribe?.();
        unsubscribe = undefined;
      };
    },
    expect: async (commands) => {
      const mine = commands.reduce((state, command) => apply(state, command, ctx()).state, getState());
      const takeBack = () => {
        if (expected !== mine) return; // another drop, or the host, has replaced it
        forget();
        emit();
      };
      forget();
      expected = mine;
      timer = setTimeout(takeBack, PATIENCE);
      emit();
      const notices: string[] = [];
      try {
        for (const command of commands) notices.push(...(await host.dispatch(command)).notices);
      } catch (error) {
        takeBack();
        throw error;
      }
      if (notices.length > 0) takeBack();
      return { notices };
    },
  };
}
