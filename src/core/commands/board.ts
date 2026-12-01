import type { AppState, Board, BoardName, Command, PanelRef, Workspace } from '../types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** Structural equality for plain JSON-like values (key order does not matter). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k)
    && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Clamps to 0..len; NaN means "at the end". */
export function clampIndex(i: number, len: number): number {
  if (Number.isNaN(i)) return len;
  return Math.min(Math.max(Math.trunc(i), 0), len);
}

/** Clamps to 0..len-1; NaN means the last column. */
function clampColumn(c: number, len: number): number {
  if (Number.isNaN(c)) return len - 1;
  return Math.min(Math.max(Math.trunc(c), 0), len - 1);
}

export function shortestColumn(board: Board): number {
  let best = 0;
  board.forEach((col, i) => { if (col.length < board[best]!.length) best = i; });
  return best;
}

export function panelAllowedOn(kind: PanelRef['kind'], board: BoardName): boolean {
  if (kind === 'group') return board === 'tabs';
  if (kind === 'links') return board === 'frequent';
  return true;
}

export function locatePanel(ws: Workspace, ref: PanelRef): { board: BoardName; column: number; index: number } | undefined {
  for (const board of ['tabs', 'frequent'] as const) {
    for (let column = 0; column < ws.boards[board].length; column++) {
      const index = ws.boards[board][column]!.findIndex((p) => p.id === ref.id && p.kind === ref.kind);
      if (index >= 0) return { board, column, index };
    }
  }
  return undefined;
}

export function removePanel(ws: Workspace, ref: PanelRef): void {
  const loc = locatePanel(ws, ref);
  if (loc) ws.boards[loc.board][loc.column]!.splice(loc.index, 1);
}

/** Adds a panel to a board; without a column it goes to the end of the shortest one. */
export function addPanel(ws: Workspace, board: BoardName, ref: PanelRef, column?: number, index?: number): void {
  const b = ws.boards[board];
  const col = column === undefined ? shortestColumn(b) : clampColumn(column, b.length);
  const cell = b[col]!;
  cell.splice(index === undefined ? cell.length : clampIndex(index, cell.length), 0, ref);
}

export function movePanel(s: AppState, c: Cmd<'movePanel'>): boolean {
  const ws = s.workspaces[c.workspaceId];
  if (!ws || !panelAllowedOn(c.panel.kind, c.board)) return false;
  const loc = locatePanel(ws, c.panel);
  if (!loc) return false;
  const target = ws.boards[c.board];
  const column = clampColumn(c.column, target.length);
  let index = clampIndex(c.index, target[column]!.length);
  const sameColumn = loc.board === c.board && loc.column === column;
  if (sameColumn && loc.index < index) index--;
  if (sameColumn && loc.index === index) return false;
  const [ref] = ws.boards[loc.board][loc.column]!.splice(loc.index, 1);
  target[column]!.splice(index, 0, ref!);
  return true;
}

export function setAllCollapsed(s: AppState, c: Cmd<'setAllCollapsed'>): boolean {
  const ws = s.workspaces[c.workspaceId];
  if (!ws) return false;
  let changed = false;
  for (const ref of ws.boards[c.board].flat()) {
    const panel = ref.kind === 'group' ? s.groups[ref.id] : s.widgets[ref.id];
    if (panel && panel.collapsed !== c.collapsed) {
      panel.collapsed = c.collapsed;
      changed = true;
    }
  }
  return changed;
}

/** Whether every panel on the tab board is collapsed. */
export function allCollapsed(s: AppState, workspaceId: string): boolean {
  return (s.workspaces[workspaceId]?.boards.tabs.flat() ?? [])
    .every((p) => (p.kind === 'group' ? s.groups[p.id] : s.widgets[p.id])?.collapsed);
}

/** Resizes every board to `columns`; overflow columns are merged, in order, into the last one. */
export function resizeBoards(s: AppState, columns: number): void {
  for (const ws of Object.values(s.workspaces)) {
    for (const name of ['tabs', 'frequent'] as const) {
      const b = ws.boards[name];
      while (b.length > columns) {
        const extra = b.pop()!;
        b[b.length - 1]!.push(...extra);
      }
      while (b.length < columns) b.push([]);
    }
  }
}
