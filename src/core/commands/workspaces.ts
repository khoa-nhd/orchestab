import { DEFAULT_VIEW } from '../defaults';
import type { AppState, Board, Command, Ctx, Effect } from '../types';
import { locatePanel, sameValue } from './board';
import { emitClose, pushUndo, repointInactive, snapshotTabs } from './lifecycle';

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

export function deleteWorkspace(s: AppState, c: Cmd<'deleteWorkspace'>, ctx: Ctx, effects: Effect[]): boolean {
  const ws = s.workspaces[c.id];
  if (!ws || s.workspaceOrder.length < 2) return false;
  const index = s.workspaceOrder.indexOf(ws.id);
  const groups = ws.boards.tabs.flat().flatMap((p) => (p.kind === 'group' ? [s.groups[p.id]!] : []));
  const widgets = Object.values(s.widgets).filter((w) => w.workspaceId === ws.id);
  const tabs = groups.flatMap((g) => g.tabIds.map((id) => s.tabs[id]!));
  const inactive = ws.inactiveTabIds.map((id) => s.tabs[id]!);
  pushUndo(s, ctx, {
    label: `Deleted workspace ${ws.name}`, kind: 'workspace',
    tabs: [...snapshotTabs(s, tabs), ...inactive.map((t, i) => ({ tab: structuredClone(t), index: i }))],
    groups: groups.map((g) => {
      const at = locatePanel(ws, { kind: 'group', id: g.id })!;
      return { group: structuredClone(g), column: at.column, index: at.index };
    }),
    widgets: structuredClone(widgets),
    workspace: { workspace: structuredClone(ws), index },
  });
  if (c.mode === 'close') {
    emitClose(effects, tabs);
    for (const t of [...tabs, ...inactive]) delete s.tabs[t.id];
  } else {
    const others = s.workspaceOrder.filter((id) => id !== ws.id);
    const target = s.workspaces[c.targetId !== undefined && others.includes(c.targetId) ? c.targetId : others[0]!]!;
    for (const t of tabs) t.groupId = target.ungroupedId;
    s.groups[target.ungroupedId]!.tabIds.push(...tabs.map((t) => t.id));
    target.inactiveTabIds.push(...ws.inactiveTabIds);
  }
  for (const g of groups) delete s.groups[g.id];
  for (const w of widgets) delete s.widgets[w.id];
  delete s.workspaces[ws.id];
  s.workspaceOrder.splice(index, 1);
  if (s.activeWorkspaceId === ws.id) s.activeWorkspaceId = s.workspaceOrder[Math.min(index, s.workspaceOrder.length - 1)]!;
  repointInactive(s);
  return true;
}
