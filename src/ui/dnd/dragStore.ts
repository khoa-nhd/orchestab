import { createContext, useCallback, useContext, useRef, useSyncExternalStore, type RefCallback } from 'react';
import { sameValue } from '../../core/commands/board';
import type { GroupColor, Id } from '../../core/types';
import type { DragItem, DropTarget } from './dropCommand';
import type { Box, Point } from './insertion';

/** Beyond the items that can be dropped on the board: a workspace's tab, which is only put in another order. */
export type Dragged = DragItem | { kind: 'workspace'; id: Id };
export type Target = DropTarget | { kind: 'workspaceOrder'; index: number };

/** How a place is shown: a line where it is, or a box around what takes the drop. */
export interface Mark { kind: 'line' | 'box'; box: Box; label?: string }
export interface Placement { target: Target; mark: Mark }

/** Says what a drop at this point means. `hit` is the innermost element there. */
export type Resolve = (point: Point, item: Dragged, hit: Element) => Placement | null;

/** What follows the pointer: kept from the start, since the tab itself may go away. */
export interface Card { title: string; url?: string; color?: GroupColor; count: number }

/** The drag in progress. Kept out of React's state so that a move renders nothing but the mark. */
export class DragStore {
  item: Dragged | null = null;
  card: Card | null = null;
  placement: Placement | null = null;
  readonly zones = new Map<Element, Resolve>();
  private readonly itemListeners = new Set<() => void>();
  private readonly placementListeners = new Set<() => void>();

  readonly subscribeItem = (listener: () => void) => this.subscribe(this.itemListeners, listener);
  readonly subscribePlacement = (listener: () => void) => this.subscribe(this.placementListeners, listener);

  setItem(item: Dragged | null, card: Card | null): void {
    this.item = item;
    this.card = card;
    this.setPlacement(null);
    for (const listener of [...this.itemListeners]) listener();
  }

  setPlacement(placement: Placement | null): void {
    if (sameValue(placement, this.placement)) return;
    this.placement = placement;
    for (const listener of [...this.placementListeners]) listener();
  }

  private subscribe(listeners: Set<() => void>, listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
}

export const DragContext = createContext<DragStore | null>(null);

export function useDragStore(): DragStore {
  const store = useContext(DragContext);
  if (!store) throw new Error('No drag context');
  return store;
}

export function useDragged(): Dragged | null {
  const store = useDragStore();
  return useSyncExternalStore(store.subscribeItem, () => store.item);
}

export function usePlacement(): Placement | null {
  const store = useDragStore();
  return useSyncExternalStore(store.subscribePlacement, () => store.placement);
}

/** Is this being dragged? Renders only what starts or stops being so. */
export function useIsDragged(kind: 'tab' | 'panel' | 'link' | 'workspace', id: Id): boolean {
  const store = useDragStore();
  return useSyncExternalStore(store.subscribeItem, () => {
    const { item } = store;
    switch (item?.kind) {
      case 'tabs': return kind === 'tab' && item.ids.includes(id);
      case 'panel': return kind === 'panel' && item.panel.id === id;
      case 'link': return kind === 'link' && item.linkId === id;
      case 'workspace': return kind === 'workspace' && item.id === id;
      default: return false;
    }
  });
}

/**
 * Makes an element take drops: pass the result as its ref. The innermost zone under the pointer that answers decides.
 * `resolve` may be a new function in every render.
 */
export function useDropTarget(resolve: Resolve): RefCallback<HTMLElement> {
  const { zones } = useDragStore();
  const latest = useRef(resolve);
  latest.current = resolve;
  return useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    zones.set(element, (point, item, hit) => latest.current(point, item, hit));
    return () => { zones.delete(element); };
  }, [zones]);
}

export function boxOf(element: Element): Box {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

/** An element that takes the drop as a whole. */
export function placeOn(target: Target, element: Element): Placement {
  return { target, mark: { kind: 'box', box: boxOf(element) } };
}
