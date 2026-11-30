import type { AppState } from '../../core/types';
import { visibleColumns } from '../columns';
import { groupTitle } from '../names';
import type { Dragged, Target } from './dragStore';

const shownColumn = (state: AppState, column: number) => (column % visibleColumns(state.settings.columns)) + 1;
const groupName = (state: AppState, id: string) => (state.groups[id] ? groupTitle(state.groups[id]) : 'a group');

/** Said while the place is chosen. */
export function describePlace(state: AppState, item: Dragged, target: Target | undefined): string {
  switch (target?.kind) {
    case undefined: return 'Not a place to drop.';
    case 'group': return `Place ${target.index + 1} in ${groupName(state, target.groupId)}.`;
    case 'cell': return item.kind === 'tabs'
      ? `New group in column ${shownColumn(state, target.column)}.`
      : `${target.board === 'frequent' ? 'Frequent, column' : 'Column'} ${shownColumn(state, target.column)}, place ${target.index + 1}.`;
    case 'workspace': return `Workspace ${state.workspaces[target.id]?.name ?? ''}.`;
    case 'links': return `Place ${target.index + 1} in ${state.widgets[target.widgetId]?.title ?? 'a list of links'}.`;
    case 'frequent': return 'Frequent.';
    case 'inactive': return 'Inactive.';
    case 'workspaceOrder': return `Place ${target.index + 1} among workspaces.`;
  }
}

/** Said after the drop. */
export function describeDrop(state: AppState, what: string, target: Target): string {
  switch (target.kind) {
    case 'group': return `Moved ${what} to ${groupName(state, target.groupId)}.`;
    case 'cell': return `Moved ${what} to column ${shownColumn(state, target.column)}.`;
    case 'workspace': return `Moved ${what} to workspace ${state.workspaces[target.id]?.name ?? ''}.`;
    case 'links': return `Added ${what} to ${state.widgets[target.widgetId]?.title ?? 'a list of links'}.`;
    case 'frequent': return `Pinned ${what} to Frequent.`;
    case 'inactive': return `Moved ${what} to Inactive.`;
    case 'workspaceOrder': return `Moved ${what}.`;
  }
}
