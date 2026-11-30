import type { AppState, Board, Id, PanelRef } from '../core/types';

const MIN_COLUMN = 260;

/** How many of a board's columns fit; column i is then shown in column i % n. */
export function visibleColumns(columns: number): number {
  return Math.max(1, Math.min(columns, Math.floor(window.innerWidth / MIN_COLUMN)));
}

/** The panels of each column that is shown. */
export function displayColumns(board: Board, visible: number): PanelRef[][] {
  return Array.from({ length: visible }, (_, n) => board.filter((_column, i) => i % visible === n).flat());
}

/** The stored cell behind a place, counted in panels, of a column that is shown: after the panel before it. */
export function storedCell(board: Board, visible: number, shown: number, place: number): { column: number; index: number } {
  const cells = board.flatMap((panels, column) => (column % visible === shown ? panels.map((_, index) => ({ column, index })) : []));
  const before = cells[Math.min(place, cells.length) - 1];
  if (before) return { column: before.column, index: before.index + 1 };
  return cells[0] ?? { column: shown, index: 0 };
}

/** The tabs of the active workspace as they are read on the page; those of collapsed groups are not there. */
export function visualOrder(state: AppState): Id[] {
  const board = state.workspaces[state.activeWorkspaceId]?.boards.tabs ?? [];
  return displayColumns(board, visibleColumns(board.length)).flat().flatMap((panel) => {
    const group = panel.kind === 'group' ? state.groups[panel.id] : undefined;
    return group && !group.collapsed ? group.tabIds : [];
  });
}
