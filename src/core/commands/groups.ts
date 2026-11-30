import { DEFAULT_VIEW } from '../defaults';
import { groupSchema } from '../schema';
import type { AppState, Command, Ctx, Effect, GroupColor } from '../types';
import { addPanel, locatePanel, removePanel, sameValue } from './board';
import { emitClose, pushUndo, repointInactive, snapshotTabs } from './lifecycle';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

const COLORS: GroupColor[] = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

function nextColor(s: AppState, workspaceId: string): GroupColor {
  const used = Object.values(s.groups).filter((g) => g.workspaceId === workspaceId && g.kind === 'normal');
  const taken = new Set(used.map((g) => g.color));
  return COLORS.find((col) => !taken.has(col)) ?? COLORS[used.length % COLORS.length]!;
}

export function createGroup(s: AppState, c: Cmd<'createGroup'>, ctx: Ctx): boolean {
  const ws = s.workspaces[c.workspaceId];
  if (!ws) return false;
  const color = c.color !== undefined && groupSchema.shape.color.safeParse(c.color).success ? c.color : nextColor(s, ws.id);
  const id = ctx.newId();
  const tabIds: string[] = [];
  for (const tid of c.tabIds ?? []) {
    const t = s.tabs[tid];
    if (!t || t.status === 'inactive' || tabIds.includes(tid)) continue;
    const source = s.groups[t.groupId];
    if (source) source.tabIds = source.tabIds.filter((x) => x !== tid);
    t.groupId = id;
    tabIds.push(tid);
  }
  s.groups[id] = {
    id, workspaceId: ws.id, kind: 'normal', title: c.title ?? '', color, tabIds,
    collapsed: false, view: { ...DEFAULT_VIEW }, neverSleep: false,
  };
  addPanel(ws, 'tabs', { kind: 'group', id }, c.column, c.index);
  return true;
}

export function updateGroup(s: AppState, c: Cmd<'updateGroup'>): boolean {
  const g = s.groups[c.id];
  if (!g) return false;
  const shape = groupSchema.shape;
  const keys = ['title', 'color', 'view', 'collapsed', 'neverSleep'] as const;
  let changed = false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(c.patch, key)) continue;
    const parsed = shape[key].safeParse(c.patch[key]);
    if (!parsed.success || sameValue(g[key], parsed.data)) continue;
    (g as unknown as Record<string, unknown>)[key] = parsed.data;
    changed = true;
  }
  return changed;
}

export function moveGroupToWorkspace(s: AppState, c: Cmd<'moveGroupToWorkspace'>): boolean {
  const g = s.groups[c.id];
  const target = s.workspaces[c.workspaceId];
  const from = g && s.workspaces[g.workspaceId];
  if (!g || !target || !from || g.kind === 'ungrouped' || g.workspaceId === target.id) return false;
  removePanel(from, { kind: 'group', id: g.id });
  g.workspaceId = target.id;
  addPanel(target, 'tabs', { kind: 'group', id: g.id });
  return true;
}

export function deleteGroup(s: AppState, c: Cmd<'deleteGroup'>, ctx: Ctx, effects: Effect[]): boolean {
  const g = s.groups[c.id];
  const ws = g && s.workspaces[g.workspaceId];
  if (!g || !ws || g.kind === 'ungrouped') return false;
  const tabs = g.tabIds.map((id) => s.tabs[id]!);
  const ref = { kind: 'group', id: g.id } as const;
  const { column, index } = locatePanel(ws, ref) ?? { column: 0, index: 0 };
  pushUndo(s, ctx, {
    label: `Deleted group ${g.title.trim() || 'Untitled'}`, kind: 'group',
    tabs: snapshotTabs(s, tabs), groups: [{ group: structuredClone(g), column, index }], widgets: [],
  });
  if (c.mode === 'close') {
    emitClose(effects, tabs);
    for (const t of tabs) delete s.tabs[t.id];
  } else {
    for (const t of tabs) t.groupId = ws.ungroupedId;
    s.groups[ws.ungroupedId]!.tabIds.push(...g.tabIds);
  }
  removePanel(ws, ref);
  delete s.groups[g.id];
  repointInactive(s);
  return true;
}
