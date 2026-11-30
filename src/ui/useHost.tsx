import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { AppState, Command } from '../core/types';
import type { OptimisticHost } from './optimistic';
import { useToast } from './Toasts';

export const HostContext = createContext<OptimisticHost | null>(null);

export function useHost(): OptimisticHost {
  const host = useContext(HostContext);
  if (!host) throw new Error('No host');
  return host;
}

/** The whole state. Every object in it is new after any change, so memoise by value. */
export function useAppState(): AppState {
  const host = useHost();
  return useSyncExternalStore(useCallback((listener) => host.subscribe(listener), [host]), () => host.getState());
}

/** Sends a command; what went wrong shows as toasts. The function stays the same between renders. */
export function useDispatch(): (command: Command) => void {
  const host = useHost();
  const toast = useToast();
  return useCallback((command: Command) => {
    void host.dispatch(command).then(({ notices }) => notices.forEach(toast));
  }, [host, toast]);
}

/** Like useDispatch; the outcome is shown before the host has it. */
export function useDrop(): (commands: Command[]) => void {
  const host = useHost();
  const toast = useToast();
  return useCallback((commands: Command[]) => {
    void host.expect(commands).then(({ notices }) => notices.forEach(toast));
  }, [host, toast]);
}
