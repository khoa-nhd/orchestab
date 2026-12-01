import { apply } from '../../core/apply';
import type { AppState, Command, Id } from '../../core/types';
import { groupTitle, tabTitle } from '../names';
import { headerHeight } from '../headerHeight';
import type { OptimisticHost } from '../optimistic';
import { describeDrop, describePlace } from './describe';
import { DragStore, type Card, type Dragged, type Placement, type Target } from './dragStore';
import { dropCommand, reorderCommand } from './dropCommand';
import type { Point } from './insertion';
import { nextStop, panelOf, stopAt, stops, type Stop } from './places';
import type { SelectionStore } from './useSelection';

const HOVER = 500;
const FOCUS_FOR = 1_500; // as long as an expected state may be shown
const TOP = 24; // below the top bar: a place chosen with the keyboard stays clear of the edges
const BOTTOM = 84;

type Source = Exclude<Dragged, { kind: 'tabs' }> | { kind: 'tab'; id: Id };

/** What a press on this element would drag. */
function sourceAt(element: Element): { source: Source; node: HTMLElement } | null {
  const interactive = element.closest<HTMLElement>('button, input, textarea, select, a, [contenteditable]');
  if (interactive) {
    const { tabId = interactive.dataset.inactiveId, workspaceId, linkId } = interactive.dataset;
    if (tabId !== undefined) return { source: { kind: 'tab', id: tabId }, node: interactive };
    if (workspaceId !== undefined) return { source: { kind: 'workspace', id: workspaceId }, node: interactive };
    const widget = linkId !== undefined ? panelOf(interactive) : null;
    return widget ? { source: { kind: 'link', widgetId: widget.id, linkId: linkId! }, node: interactive } : null;
  }
  const header = element.closest<HTMLElement>('.panel-header');
  const panel = header && panelOf(header);
  return panel ? { source: { kind: 'panel', panel }, node: header } : null;
}

const nameOf = ({ title, count }: Card) => (count > 1 ? `${count} tabs` : title);
const isKeyboard = (e: Event): e is KeyboardEvent => 'key' in e;
const tileOf = (id: Id) => document.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`);

/** Everything about a drag that is not React's. dnd-kit's sensors say when it starts and ends. */
export class DragController {
  readonly store = new DragStore();
  private pressed: Source | null = null;
  private point: Point | null = null; // of the pointer; null while the keyboard drags
  private stop: Stop | null = null; // of the keyboard
  private hover: { over: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
  private refocus: Id | null = null;
  private stopFocusing: (() => void) | null = null;
  private outcome = '';
  private release: (() => void) | null = null;

  constructor(
    private readonly host: OptimisticHost,
    private readonly selection: SelectionStore,
    private readonly drop: (commands: Command[]) => void,
    private readonly dispatch: (command: Command) => void,
    private readonly board: () => Element | null,
    private readonly openFrequent: () => void,
  ) {}

  /** A press that may become a drag: gives the element that is picked up, or null. */
  press(event: PointerEvent | KeyboardEvent): HTMLElement | null {
    if (this.store.item) return null;
    this.stopFocusing?.();
    const target = event.target as Element;
    const found = sourceAt(target);
    if (!found || (isKeyboard(event) && (found.node.dataset.tabId === undefined || found.node !== target))) return null;
    this.pressed = found.source;
    this.listen(isKeyboard(event) ? null : { x: event.clientX, y: event.clientY });
    return found.node;
  }

  start(): void {
    const state = this.host.getState();
    const item = this.pressed && this.itemOf(this.pressed);
    const card = item && this.cardOf(state, item);
    if (!item || !card) return;
    const tabId = this.pressed?.kind === 'tab' ? this.pressed.id : null;
    this.refocus = tabId !== null && document.activeElement === tileOf(tabId) ? tabId : null;
    this.store.setItem(item, card);
    if (!this.point) this.stop = this.ownPlace(state, item);
    this.update();
  }

  /** dnd-kit's coordinate getter: takes the drag to the next place, and says where that is. */
  step(event: KeyboardEvent): Point | undefined {
    const { item } = this.store;
    const board = this.board();
    if (!item || !board || !this.stop || !event.code.startsWith('Arrow')) return undefined;
    const state = this.host.getState();
    const next = nextStop(stops(state, board, item), this.stop, event.code, (stop) => this.commandFor(state, item, stop.target) !== null);
    if (next) {
      const { box } = next.mark;
      const over = Math.min(0, box.top - headerHeight() - TOP) || Math.max(0, box.top + box.height - (window.innerHeight - BOTTOM));
      const before = window.scrollY;
      if (over !== 0) window.scrollBy({ top: over, behavior: 'instant' });
      // It scrolled by a known way: nothing has to be measured again.
      const mark = { ...next.mark, box: { ...box, top: box.top - (window.scrollY - before) } };
      this.stop = { ...next, mark };
      this.store.setPlacement({ target: next.target, mark });
    }
    const { left, top } = this.stop.mark.box;
    return { x: left + 16, y: top + 8 };
  }

  end(): void {
    const { item, card } = this.store;
    if (!item || !card) return this.finish('Nothing was moved.');
    this.update(); // the state may have changed since the last move
    const placement = this.store.placement;
    const state = this.host.getState();
    const commands = placement ? this.commandsFor(state, item, placement.target) : [];
    const moved = placement && commands.length > 0;
    this.finish(moved ? describeDrop(state, nameOf(card), placement.target) : 'Nothing was moved.');
    if (moved) this.drop(commands);
    this.keepFocus();
    if (moved && item.kind === 'tabs') this.settle(item.ids);
  }

  cancel(): void {
    this.finish('Moving was cancelled.');
  }

  readonly announcements = {
    onDragStart: () => `Picked up ${this.store.card ? nameOf(this.store.card) : 'nothing'}.`,
    onDragMove: () => {
      const { item, placement } = this.store;
      return item ? describePlace(this.host.getState(), item, placement?.target) : undefined;
    },
    onDragOver: () => undefined,
    onDragEnd: () => this.outcome,
    onDragCancel: () => this.outcome,
  };

  private itemOf(source: Source): Dragged {
    return source.kind === 'tab' ? { kind: 'tabs', ids: this.selection.with(source.id) } : source;
  }

  private cardOf(state: AppState, item: Dragged): Card | null {
    if (item.kind === 'tabs') {
      const pressed = this.pressed?.kind === 'tab' ? state.tabs[this.pressed.id] : undefined;
      const count = item.ids.length;
      return pressed ? { title: tabTitle(pressed), url: pressed.url, count } : null;
    }
    if (item.kind === 'workspace') {
      const workspace = state.workspaces[item.id];
      return workspace ? { title: workspace.name, count: 1 } : null;
    }
    if (item.kind === 'link') {
      const widget = state.widgets[item.widgetId];
      const link = widget?.kind === 'links' ? widget.links.find((l) => l.id === item.linkId) : undefined;
      return link ? { title: tabTitle(link), url: link.url, count: 1 } : null;
    }
    const group = item.panel.kind === 'group' ? state.groups[item.panel.id] : undefined;
    const title = group ? groupTitle(group) : state.widgets[item.panel.id]?.title;
    return title === undefined ? null : { title, count: 1, ...(group ? { color: group.color } : {}) };
  }

  private commandFor(state: AppState, item: Dragged, target: Target): Command | null {
    if (item.kind === 'workspace') return target.kind === 'workspaceOrder' ? reorderCommand(state, item.id, target.index) : null;
    return target.kind === 'workspaceOrder' ? null : dropCommand(state, item, target);
  }

  /** A group dropped on a cell of another workspace takes two. */
  private commandsFor(state: AppState, item: Dragged, target: Target): Command[] {
    const first = this.commandFor(state, item, target);
    if (!first) return [];
    if (first.type !== 'moveGroupToWorkspace' || target.kind !== 'cell') return [first];
    const there = apply(state, first, { now: Date.now(), newId: () => '' }).state;
    const second = this.commandFor(there, item, target);
    return second ? [first, second] : [first];
  }

  /** Where the keyboard starts: the tile's own place. */
  private ownPlace(state: AppState, item: Dragged): Stop | null {
    const board = this.board();
    const id = this.pressed?.kind === 'tab' ? this.pressed.id : undefined;
    const group = id !== undefined ? state.groups[state.tabs[id]?.groupId ?? ''] : undefined;
    if (!board || !group) return null;
    return stopAt(state, board, item, { kind: 'group', groupId: group.id, index: group.tabIds.indexOf(id!) });
  }

  /** Finds the place anew: after a move, a scroll, or a change of the state. */
  private update(): void {
    const { item } = this.store;
    if (item) this.store.setPlacement(this.point ? this.placeAt(this.point, item) : this.keyboardPlace(item));
  }

  private keyboardPlace(item: Dragged): Placement | null {
    const board = this.board();
    const state = this.host.getState();
    const target = this.stop?.target;
    const found = board && target ? stopAt(state, board, item, target) : null;
    if (!found) return null;
    this.stop = found;
    return this.commandFor(state, item, found.target) ? { target: found.target, mark: found.mark } : null;
  }

  private placeAt(point: Point, item: Dragged): Placement | null {
    const hit = document.elementFromPoint?.(point.x, point.y) ?? null;
    this.hoverOver(item.kind === 'workspace' ? null : hit?.closest<HTMLElement>('[data-workspace-id], [data-frequent-toggle]') ?? null);
    for (let element = hit; element; element = element.parentElement) {
      const placement = this.store.zones.get(element)?.(point, item, hit!);
      if (placement) return this.commandFor(this.host.getState(), item, placement.target) ? placement : null;
    }
    return null;
  }

  /** Staying over a workspace's tab shows that workspace; over the Frequent button, Frequent. */
  private hoverOver(over: HTMLElement | null): void {
    if ((this.hover?.over ?? null) === over) return;
    if (this.hover) clearTimeout(this.hover.timer);
    this.hover = over && {
      over,
      timer: setTimeout(() => {
        const id = over.dataset.workspaceId;
        if (id === undefined) this.openFrequent();
        else if (this.host.getState().activeWorkspaceId !== id) this.dispatch({ type: 'selectWorkspace', id });
      }, HOVER),
    };
  }

  private finish(outcome: string): void {
    this.outcome = outcome;
    this.hoverOver(null);
    this.release?.();
    this.stop = null;
    this.pressed = null;
    this.store.setItem(null, null);
  }

  /** From the press on: where the pointer is, and what else moves the places. */
  private listen(at: Point | null): void {
    this.release?.();
    this.point = at;
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    const move = (e: PointerEvent) => {
      if (!this.point) return;
      this.point = { x: e.clientX, y: e.clientY };
      this.update();
    };
    const update = () => this.update();
    // What comes before dnd-kit has rendered the start of a drag ends it there, but says so to nobody.
    const after = (finish: () => void) => () => setTimeout(() => {
      if (this.point && !listening.signal.aborted) finish();
    });
    const cancel = after(() => this.cancel());
    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', after(() => this.end()), options);
    for (const type of ['pointercancel', 'resize', 'visibilitychange']) window.addEventListener(type, cancel, options);
    window.addEventListener('keydown', (e) => { if (e.code === 'Escape') cancel(); }, options);
    window.addEventListener('scroll', update, options);
    window.addEventListener('transitionend', (e) => { if (e.propertyName === 'grid-template-rows') update(); }, options); // Frequent has slid
    if (!at) {
      // Space held down would drop at once; Tab would leave the tile behind.
      window.addEventListener('keydown', (e) => {
        if (!this.store.item || !((e.repeat && !e.code.startsWith('Arrow')) || e.code === 'Tab')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
      }, options);
    }
    const unsubscribe = this.host.subscribe(() => queueMicrotask(update)); // once it is rendered
    this.release = () => {
      listening.abort();
      unsubscribe();
      this.release = null;
    };
  }

  /** A tile that goes to another group is a new element: the focus follows it. */
  private keepFocus(): void {
    const id = this.refocus;
    this.refocus = null;
    if (id === null) return;
    const focus = () => setTimeout(() => {
      if (document.activeElement === document.body || document.activeElement === null) tileOf(id)?.focus({ preventScroll: true });
    });
    focus();
    const unsubscribe = this.host.subscribe(focus);
    const timer = setTimeout(() => this.stopFocusing?.(), FOCUS_FOR);
    this.stopFocusing = () => {
      unsubscribe();
      clearTimeout(timer);
      this.stopFocusing = null;
    };
  }

  /** The dropped tiles come to rest. */
  private settle(ids: Id[]): void {
    setTimeout(() => {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches !== false) return;
      for (const id of ids) {
        tileOf(id)?.animate([{ opacity: .4, transform: 'scale(.97)' }, {}], { duration: 140, easing: 'cubic-bezier(.2, .8, .2, 1)' });
      }
    });
  }
}
