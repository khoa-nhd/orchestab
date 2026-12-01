import { locatePanel, panelAllowedOn, sameValue } from '../../core/commands/board';
import type { AppState, BoardName, Command, Id, PanelRef, Tab } from '../../core/types';
import { tabTitle } from '../names';

export type DragItem = { kind: 'tabs'; ids: Id[] } | { kind: 'panel'; panel: PanelRef } | { kind: 'link'; widgetId: Id; linkId: Id };
/** Every index counts before what is dragged is taken away, in the stored board. */
export type DropTarget = { kind: 'group'; groupId: Id; index: number } | { kind: 'cell'; board: BoardName; column: number; index: number }
  | { kind: 'workspace'; id: Id } | { kind: 'links'; widgetId: Id; index: number } | { kind: 'frequent' } | { kind: 'inactive' };

/** The order with `ids` at `index`. */
function moved(order: Id[], ids: Id[], index: number): Id[] {
  const at = Math.min(Math.max(index, 0), order.length);
  const moving = new Set(ids);
  const rest = (part: Id[]) => part.filter((id) => !moving.has(id));
  return [...rest(order.slice(0, at)), ...ids, ...rest(order.slice(at))];
}

function dropTabs(state: AppState, ids: Id[], target: DropTarget): Command | null {
  const tabs = [...new Set(ids)].flatMap((id): Tab[] => (state.tabs[id] ? [state.tabs[id]] : []));
  const active = tabs.filter((t) => t.status !== 'inactive');
  const tabIds = active.map((t) => t.id);
  const workspaceId = state.activeWorkspaceId;
  const entries = active.length === 0 && tabs.length > 0; // dragged out of Inactive
  const restore = (where: Partial<Extract<Command, { type: 'restoreInactive' }>>): Command => (
    { type: 'restoreInactive', tabIds: tabs.map((t) => t.id), open: false, ...where }
  );
  switch (target.kind) {
    case 'links':
      return tabs.length > 0 && state.widgets[target.widgetId]?.kind === 'links'
        ? { type: 'addLinks', widgetId: target.widgetId, links: tabs.map((t) => ({ url: t.url, title: tabTitle(t) })), index: target.index } : null;
    case 'frequent':
      return tabs.length > 0 ? { type: 'pinTabs', tabIds: tabs.map((t) => t.id), workspaceId } : null;
    case 'inactive':
      return active.length > 0 ? { type: 'stashTabs', tabIds } : null;
    case 'group': {
      const group = state.groups[target.groupId];
      if (group && entries) return restore({ groupId: group.id, index: target.index });
      if (!group || active.length === 0 || sameValue(moved(group.tabIds, tabIds, target.index), group.tabIds)) return null;
      return { type: 'moveTabs', tabIds, groupId: group.id, index: target.index };
    }
    case 'cell': {
      const { board, column, index } = target;
      if (board !== 'tabs' || tabs.length === 0 || !state.workspaces[workspaceId]?.boards.tabs[column]) return null;
      if (entries) return restore({ workspaceId, column, index });
      return { type: 'createGroup', workspaceId, tabIds, column, index };
    }
    case 'workspace': {
      const workspace = state.workspaces[target.id];
      if (workspace && entries) return restore({ groupId: workspace.ungroupedId });
      if (!workspace || active.length === 0 || active.every((t) => t.groupId === workspace.ungroupedId)) return null;
      return { type: 'moveTabsToWorkspace', tabIds, workspaceId: workspace.id };
    }
  }
}

/** A group dropped on a cell of another workspace goes to that workspace first; the cell then takes a second drop. */
function dropPanel(state: AppState, panel: PanelRef, target: DropTarget): Command | null {
  const group = panel.kind === 'group' ? state.groups[panel.id] : undefined;
  const from = group?.workspaceId ?? state.widgets[panel.id]?.workspaceId;
  const workspace = from === undefined ? undefined : state.workspaces[from];
  const at = workspace && locatePanel(workspace, panel);
  if (!workspace || !at) return null;
  const toWorkspace = (id: Id): Command | null => (
    group?.kind === 'normal' && state.workspaces[id] && id !== workspace.id ? { type: 'moveGroupToWorkspace', id: group.id, workspaceId: id } : null
  );
  if (target.kind === 'workspace') return toWorkspace(target.id);
  if (target.kind !== 'cell' || !panelAllowedOn(panel.kind, target.board)) return null;
  const { board, column, index } = target;
  if (!state.workspaces[state.activeWorkspaceId]?.boards[board][column]) return null;
  if (workspace.id !== state.activeWorkspaceId) return toWorkspace(state.activeWorkspaceId);
  const inPlace = at.board === board && at.column === column && (index === at.index || index === at.index + 1);
  return inPlace ? null : { type: 'movePanel', workspaceId: workspace.id, panel, board, column, index };
}

function dropLink(state: AppState, widgetId: Id, linkId: Id, target: DropTarget): Command | null {
  const from = state.widgets[widgetId];
  if (target.kind !== 'links' || from?.kind !== 'links' || state.widgets[target.widgetId]?.kind !== 'links') return null;
  const at = from.links.findIndex((l) => l.id === linkId);
  if (at < 0 || (target.widgetId === widgetId && (target.index === at || target.index === at + 1))) return null;
  return { type: 'moveLink', linkId, fromWidgetId: widgetId, toWidgetId: target.widgetId, index: target.index };
}

/** What a drop means; null when it is not possible or changes nothing. Pure. */
export function dropCommand(state: AppState, item: DragItem, target: DropTarget): Command | null {
  switch (item.kind) {
    case 'tabs': return dropTabs(state, item.ids, target);
    case 'panel': return dropPanel(state, item.panel, target);
    case 'link': return dropLink(state, item.widgetId, item.linkId, target);
  }
}

/** Puts a workspace's tab at `index`, counted before it is taken away. */
export function reorderCommand(state: AppState, id: Id, index: number): Command | null {
  if (!state.workspaceOrder.includes(id)) return null;
  const order = moved(state.workspaceOrder, [id], index);
  return sameValue(order, state.workspaceOrder) ? null : { type: 'reorderWorkspaces', order };
}
