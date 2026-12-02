import { apply } from '../core/apply';
import type { AppState, Command, Ctx } from '../core/types';
import type { Host } from '../host/Host';

const PATIENCE = 1_500;

let n = 0;
const ctx = (): Ctx => ({ now: Date.now(), newId: () => `expected-${++n}` });

export interface OptimisticHost extends Host {
  /** Tells of every single command, before it is sent. */
  onSent(listener: (command: Command) => void): () => void;
  /**
   * Sends commands and shows what they should lead to until the host has its next state, at most for 1.5 s. Several
   * go one after the other, while all went well, and the host's state is shown once it has them all. */
  expect(commands: Command[]): Promise<{ notices: string[] }>;
}

/** The host, with an expected state in front of its own now and then. The host's own is never changed. */
export function optimistic(host: Host): OptimisticHost {
  /** `reached` tells whether a new state of the host takes its place. */
  let expected: { state: AppState; reached: () => boolean } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const sentListeners = new Set<(command: Command) => void>();
  let unsubscribe: (() => void) | undefined;
  const emit = () => { for (const listener of [...listeners]) listener(); };
  const forget = () => {
    expected = undefined;
    clearTimeout(timer);
  };
  const getState = () => expected?.state ?? host.getState();

  return {
    get currentWindowId() { return host.currentWindowId; },
    get mode() { return host.mode; },
    get ready() { return host.ready; },
    dispatch: (command) => {
      for (const listener of [...sentListeners]) listener(command);
      return host.dispatch(command);
    },
    onSent: (listener) => {
      sentListeners.add(listener);
      return () => { sentListeners.delete(listener); };
    },
    faviconUrl: (url, size) => host.faviconUrl(url, size),
    onNotice: (listener) => host.onNotice?.(listener) ?? (() => {}),
    ...(host.onImportUndoable ? { onImportUndoable: (listener: (undoable: boolean) => void) => host.onImportUndoable!(listener) } : {}),
    ...(host.undoImport ? { undoImport: () => host.undoImport!() } : {}),
    ...(host.suggest ? { suggest: (query: string, options: { google: boolean; signal: AbortSignal }) => host.suggest!(query, options) } : {}),
    getState,
    subscribe: (listener) => {
      listeners.add(listener);
      unsubscribe ??= host.subscribe(() => {
        if (!expected || expected.reached()) forget();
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
      let answered = commands.length < 2;
      const last = commands.at(-1);
      const mine = {
        state: commands.reduce((state, command) => apply(state, command, ctx()).state, getState()),
        // Of one command the next state will do. Of several, that must have the last: it has nothing left to change.
        reached: () => answered && (commands.length < 2 || apply(host.getState(), last!, ctx()).state === host.getState()),
      };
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
        for (const command of commands) {
          if (notices.length > 0) break; // the next one builds on what did not happen
          notices.push(...(await host.dispatch(command)).notices);
        }
        answered = true;
      } catch (error) {
        takeBack();
        throw error;
      }
      if (notices.length > 0 || (commands.length > 1 && mine.reached())) takeBack();
      return { notices };
    },
  };
}
