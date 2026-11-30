import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Id } from '../../core/types';
import { visualOrder } from '../columns';
import { useHost } from '../useHost';

/** The selected tabs of the active workspace, among those that are shown. */
export class SelectionStore {
  ids: ReadonlySet<Id> = new Set();
  private anchor: Id | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(/** The tabs that are shown, as they are read. */ readonly order: () => Id[]) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  set(ids: Iterable<Id>): void {
    const next = new Set(ids);
    if (next.size === this.ids.size && [...next].every((id) => this.ids.has(id))) return;
    this.ids = next;
    for (const listener of [...this.listeners]) listener();
  }

  readonly clear = (): void => this.set([]);

  /** True: the click selected, and opens nothing. */
  readonly click = (id: Id, { ctrlKey, shiftKey }: { ctrlKey: boolean; shiftKey: boolean }): boolean => {
    const order = this.order();
    if (shiftKey) {
      const from = order.indexOf(this.anchor ?? id);
      const to = order.indexOf(id);
      const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
      this.anchor ??= id;
      this.set(ctrlKey ? [...this.ids, ...range] : range);
      return true;
    }
    this.anchor = id;
    if (!ctrlKey) {
      this.clear();
      return false;
    }
    const next = new Set(this.ids);
    if (!next.delete(id)) next.add(id);
    this.set(next);
    return true;
  };

  /** Selects the tabs a marquee touches; a Shift range then starts at the first of them. */
  sweep(ids: Id[]): void {
    this.anchor = ids[0] ?? this.anchor;
    this.set(ids);
  }

  /** The tab and, if it is selected, all that are, as they are read. */
  with(id: Id): Id[] {
    return this.ids.has(id) ? this.order().filter((other) => this.ids.has(other)) : [id];
  }

  /** Forgets what is not shown any more. */
  prune(): void {
    if (this.ids.size === 0 && this.anchor === undefined) return;
    const shown = new Set(this.order());
    if (this.anchor !== undefined && !shown.has(this.anchor)) this.anchor = undefined;
    this.set([...this.ids].filter((id) => shown.has(id)));
  }
}

const SelectionContext = createContext<SelectionStore | null>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const host = useHost();
  const store = useMemo(() => new SelectionStore(() => visualOrder(host.getState())), [host]);
  useEffect(() => host.subscribe(() => store.prune()), [host, store]);
  return <SelectionContext value={store}>{children}</SelectionContext>;
}

/** For use outside of rendering: it never renders anything. */
export function useSelectionStore(): SelectionStore {
  const store = useContext(SelectionContext);
  if (!store) throw new Error('No selection context');
  return store;
}

/** Renders on every change of the selection; a single tile asks useIsSelected. */
export function useSelection(): { ids: Set<Id>; click(id: Id, e: { ctrlKey: boolean; shiftKey: boolean }): boolean; clear(): void } {
  const store = useSelectionStore();
  const ids = useSyncExternalStore(store.subscribe, () => store.ids);
  return useMemo(() => ({ ids: new Set(ids), click: store.click, clear: store.clear }), [store, ids]);
}

export function useIsSelected(id: Id): boolean {
  const store = useSelectionStore();
  return useSyncExternalStore(store.subscribe, () => store.ids.has(id));
}
