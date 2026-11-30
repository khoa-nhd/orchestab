import type { AppState, BoardName, Group, Id, PanelRef, View, Widget } from '../../core/types';
import { displayColumns, storedCell, visibleColumns } from '../columns';
import { boxOf, placeOn, type Dragged, type Placement, type Resolve, type Target } from './dragStore';
import { insertionAt, lineBeside, type Box, type Insertion, type Point } from './insertion';

const keyOf = (panel: PanelRef) => `${panel.kind}:${panel.id}`;
const columnsOf = (board: Element) => [...board.querySelectorAll<HTMLElement>(':scope > [data-column]')];
const panelsOf = (column: Element) => [...column.querySelectorAll<HTMLElement>(':scope > [data-panel]')];
const tilesOf = (section: Element) => [...section.querySelectorAll<HTMLElement>('.tiles > li')];

const boardOf = (element: Element) => element.closest<HTMLElement>('[data-board]')!.dataset.board as BoardName;

/** Beside which tile of a section a point lies; undefined where none is shown. */
function tileAt(layout: View['layout'], section: Element, point: Point): (Insertion & { box: Box }) | undefined {
  const boxes = tilesOf(section).map(boxOf);
  const found = insertionAt(layout, boxes, point);
  return found ? { ...found, box: boxes[found.at]! } : undefined;
}

/** A place among links, like the one in a group. */
function placeInLinks(widget: Extract<Widget, { kind: 'links' }>, section: Element, point: Point): Placement {
  const beside = tileAt(widget.view.layout, section, point); // none when it is collapsed
  if (!beside) return placeOn({ kind: 'links', widgetId: widget.id, index: widget.links.length }, section);
  return {
    target: { kind: 'links', widgetId: widget.id, index: beside.index },
    mark: { kind: 'line', box: lineBeside(widget.view.layout, beside.box, beside.side) },
  };
}

/** A place in a group: beside a tile, whose box is given; without one, at the end, with the section marked. */
function placeInGroup(group: Group, section: Element, beside?: Insertion & { box: Box }): Placement {
  if (!beside) return placeOn({ kind: 'group', groupId: group.id, index: group.tabIds.length }, section);
  return {
    target: { kind: 'group', groupId: group.id, index: beside.index },
    mark: { kind: 'line', box: lineBeside(group.view.layout, beside.box, beside.side) },
  };
}

/** The place before the `index`-th tile, or after the last one. */
function beside(boxes: Box[], index: number): (Insertion & { box: Box }) | undefined {
  const box = boxes[index];
  if (box) return { index, at: index, side: 'before', box };
  const last = boxes.at(-1);
  return last && { index: boxes.length, at: boxes.length - 1, side: 'after', box: last };
}

/** A cell of a board, before the `place`-th panel drawn in a column. */
function placeInColumn(state: AppState, column: HTMLElement, place: number, item: Dragged): Placement {
  const name = boardOf(column);
  const board = state.workspaces[state.activeWorkspaceId]!.boards[name];
  const visible = visibleColumns(board.length);
  const shown = Number(column.dataset.column);
  const drawn = panelsOf(column);
  const next = drawn[place];
  const previous = drawn[place - 1];
  const refs = displayColumns(board, visible)[shown]?.map(keyOf) ?? []; // also those that are not drawn
  const stored = next ? refs.indexOf(next.dataset.panel!) : refs.length;
  const { left, top, width } = boxOf(column);
  const y = next ? boxOf(next).top - 7 : previous ? boxOf(previous).top + boxOf(previous).height + 5 : top;
  return {
    target: { kind: 'cell', board: name, ...storedCell(board, visible, shown, Math.max(0, stored)) },
    mark: { kind: 'line', box: { left, top: y, width, height: 2 }, ...(item.kind === 'tabs' ? { label: 'New group' } : {}) },
  };
}

/**
 * What a drop on a board means. Tabs go into groups, among links or, between panels, into a new group; links go among
 * links; panels go between panels. Elsewhere in Frequent it is Frequent that takes tabs.
 */
export function boardTarget(getState: () => AppState): Resolve {
  return (point, item, hit) => {
    const element = hit.closest('[data-board]');
    if (!element || item.kind === 'workspace') return null;
    const state = getState();
    const section = hit.closest<HTMLElement>('[data-panel]');
    if (item.kind !== 'panel' && section) {
      const [kind, id] = split(section.dataset.panel!);
      const widget = state.widgets[id];
      if (kind === 'links' && widget?.kind === 'links') return placeInLinks(widget, section, point);
      const group = kind === 'group' && item.kind === 'tabs' ? state.groups[id] : undefined;
      if (group) return placeInGroup(group, section, tileAt(group.view.layout, section, point)); // collapsed, it shows none
    }
    if (item.kind === 'link' || (item.kind === 'tabs' && boardOf(element) === 'frequent')) return null;
    const column = nearestColumn(element, point);
    if (!column) return null;
    const drawn = panelsOf(column);
    const before = drawn.findIndex((panel) => {
      const { top, height } = boxOf(panel);
      return point.y < top + height / 2;
    });
    const place = before < 0 ? drawn.length : before;
    if (item.kind === 'panel') {
      // Where folded columns meet, the cell beside a panel may be another one than its own, yet looks the same.
      const own = drawn.findIndex((panel) => panel.dataset.panel === keyOf(item.panel));
      if (own >= 0 && (place === own || place === own + 1)) return null;
    }
    return placeInColumn(state, column, place, item);
  };
}

function split(key: string): [kind: string, id: Id] {
  const at = key.indexOf(':');
  return [key.slice(0, at), key.slice(at + 1)];
}

/** The panel an element belongs to. */
export function panelOf(element: Element): PanelRef | null {
  const key = element.closest<HTMLElement>('[data-panel]')?.dataset.panel;
  if (!key) return null;
  const [kind, id] = split(key);
  return { kind: kind as PanelRef['kind'], id };
}

function nearestColumn(board: Element, { x }: Point): HTMLElement | undefined {
  const distance = (column: Element) => {
    const { left, width } = boxOf(column);
    return Math.max(left - x, 0, x - left - width);
  };
  return columnsOf(board).sort((a, b) => distance(a) - distance(b))[0];
}

/** The places the keyboard can take tabs to, with the column they are shown in. */
export interface Stop extends Placement { column: number; panel?: string }

/** All of them. Measures every tile, once. */
export function stops(state: AppState, board: Element, item: Dragged): Stop[] {
  return columnsOf(board).flatMap((column) => {
    const shown = Number(column.dataset.column);
    const groups = panelsOf(column).flatMap((section): Stop[] => {
      const [kind, id] = split(section.dataset.panel!);
      const group = kind === 'group' ? state.groups[id] : undefined;
      if (!group) return [];
      const boxes = group.collapsed ? [] : tilesOf(section).map(boxOf);
      return Array.from({ length: boxes.length + 1 }, (_, index) => (
        { ...placeInGroup(group, section, beside(boxes, index)), column: shown, panel: section.dataset.panel! }
      ));
    });
    return [...groups, { ...placeInColumn(state, column, panelsOf(column).length, item), column: shown }];
  });
}

/** The same place, measured anew: one tile. Null when it is not there any more. */
export function stopAt(state: AppState, board: Element, item: Dragged, target: Target): Stop | null {
  if (target.kind === 'cell') {
    const shown = target.column % visibleColumns(state.workspaces[state.activeWorkspaceId]!.boards.tabs.length);
    const column = columnsOf(board)[shown];
    return column ? { ...placeInColumn(state, column, panelsOf(column).length, item), column: shown } : null;
  }
  const group = target.kind === 'group' ? state.groups[target.groupId] : undefined;
  if (!group || target.kind !== 'group') return null;
  const panel = keyOf({ kind: 'group', id: group.id });
  const section = board.querySelector<HTMLElement>(`[data-panel="${CSS.escape(panel)}"]`);
  const column = section?.closest<HTMLElement>('[data-column]');
  if (!section || !column) return null;
  const tiles = group.collapsed ? [] : tilesOf(section);
  const index = Math.min(target.index, tiles.length);
  const at = Math.min(index, tiles.length - 1);
  const where = tiles[at] && { index, at, side: index > at ? 'after' as const : 'before' as const, box: boxOf(tiles[at]) };
  return { ...placeInGroup(group, section, where), column: Number(column.dataset.column), panel };
}

const centre = ({ mark: { box } }: Placement): Point => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });

/** The next place in the direction of an arrow key, if allowed: along rows of icons, through a column, or to the column beside. */
export function nextStop(all: Stop[], from: Stop, key: string, allowed: (stop: Stop) => boolean): Stop | undefined {
  const here = centre(from);
  const sign = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1;
  const others = all.map((stop) => {
    const { x, y } = centre(stop);
    return { stop, dx: (x - here.x) * sign, dy: (y - here.y) * sign };
  });
  const nearest = (list: typeof others, first: 'dx' | 'dy', second: 'dx' | 'dy') => list
    .sort((a, b) => Math.round(Math.abs(a[first]) - Math.abs(b[first])) || Math.abs(a[second]) - Math.abs(b[second]))
    .find(({ stop }) => allowed(stop))?.stop;
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    return nearest(others.filter(({ stop, dy }) => stop.column === from.column && dy > 2), 'dy', 'dx');
  }
  const inRow = others.filter(({ stop, dx, dy }) => stop.panel !== undefined && stop.panel === from.panel && dx > 2 && Math.abs(dy) < 4);
  const along = nearest(inRow, 'dx', 'dy');
  if (along) return along;
  const columns = others.filter(({ stop }) => (stop.column - from.column) * sign > 0);
  const closest = Math.min(...new Set(columns.map(({ stop }) => Math.abs(stop.column - from.column))));
  return nearest(columns.filter(({ stop }) => Math.abs(stop.column - from.column) === closest), 'dy', 'dx');
}
