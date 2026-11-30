import { DEFAULT_VIEW } from '../defaults';
import type { AppState, Board, Command, Ctx } from '../types';
import { sameValue } from './board';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

export function createWorkspace(s: AppState, c: Cmd<'createWorkspace'>, ctx: Ctx): boolean {
  const name = c.name.trim();
  if (!name) return false;
  const id = ctx.newId();
  const ungroupedId = ctx.newId();
  const empty = (): Board => Array.from({ length: s.settings.columns }, () => []);
  const tabs = empty();
  tabs[0] = [{ kind: 'group', id: ungroupedId }];
  s.workspaces[id] = { id, name, ungroupedId, boards: { tabs, frequent: empty() }, inactiveTabIds: [] };
  s.groups[ungroupedId] = {
    id: ungroupedId, workspaceId: id, kind: 'ungrouped', title: 'Ungrouped', color: 'grey',
    tabIds: [], collapsed: false, view: { ...DEFAULT_VIEW }, neverSleep: false,
  };
  s.workspaceOrder.push(id);
  s.activeWorkspaceId = id;
  return true;
}

export function renameWorkspace(s: AppState, c: Cmd<'renameWorkspace'>): boolean {
  const ws = s.workspaces[c.id];
  const name = c.name.trim();
  if (!ws || !name || ws.name === name) return false;
  ws.name = name;
  return true;
}

export function selectWorkspace(s: AppState, c: Cmd<'selectWorkspace'>): boolean {
  if (!s.workspaces[c.id] || s.activeWorkspaceId === c.id) return false;
  s.activeWorkspaceId = c.id;
  return true;
}

export function reorderWorkspaces(s: AppState, c: Cmd<'reorderWorkspaces'>): boolean {
  const isPermutation = c.order.length === s.workspaceOrder.length
    && new Set(c.order).size === c.order.length && c.order.every((id) => s.workspaces[id]);
  if (!isPermutation || sameValue(c.order, s.workspaceOrder)) return false;
  s.workspaceOrder = [...c.order];
  return true;
}
