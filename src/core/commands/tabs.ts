import type { AppState, Command, Id } from '../types';
import { clampIndex } from './board';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** Existing, non-inactive tabs, each once, in the order given. */
function movableTabs(s: AppState, ids: Id[]): Id[] {
  const out: Id[] = [];
  for (const id of ids) {
    const t = s.tabs[id];
    if (t && t.status !== 'inactive' && !out.includes(id)) out.push(id);
  }
  return out;
}

function snapshot(s: AppState, groupIds: Id[]): string {
  return JSON.stringify(groupIds.map((g) => s.groups[g]?.tabIds));
}

/** Takes the tabs out of their groups and puts them into `target` at `index`. */
function relocate(s: AppState, ids: Id[], targetId: Id, index: number): boolean {
  const target = s.groups[targetId]!;
  const affected = [...new Set([targetId, ...ids.map((id) => s.tabs[id]!.groupId)])];
  const before = snapshot(s, affected);
  const moving = new Set(ids);
  const at = clampIndex(index, target.tabIds.length);
  const insertAt = at - target.tabIds.slice(0, at).filter((id) => moving.has(id)).length; // index counts before removal
  for (const g of affected) {
    const group = s.groups[g];
    if (group) group.tabIds = group.tabIds.filter((id) => !moving.has(id));
  }
  target.tabIds.splice(insertAt, 0, ...ids);
  for (const id of ids) s.tabs[id]!.groupId = targetId;
  return snapshot(s, affected) !== before;
}

export function moveTabs(s: AppState, c: Cmd<'moveTabs'>): boolean {
  if (!s.groups[c.groupId]) return false;
  const ids = movableTabs(s, c.tabIds);
  return ids.length > 0 && relocate(s, ids, c.groupId, c.index);
}

export function moveTabsToWorkspace(s: AppState, c: Cmd<'moveTabsToWorkspace'>): boolean {
  const ws = s.workspaces[c.workspaceId];
  if (!ws) return false;
  const ids = movableTabs(s, c.tabIds).filter((id) => s.tabs[id]!.groupId !== ws.ungroupedId);
  return ids.length > 0 && relocate(s, ids, ws.ungroupedId, Infinity);
}

export function setNeverSleep(s: AppState, c: Cmd<'setNeverSleep'>): boolean {
  let changed = false;
  for (const id of c.tabIds) {
    const t = s.tabs[id];
    if (t && t.neverSleep !== c.value) {
      t.neverSleep = c.value;
      changed = true;
    }
  }
  return changed;
}
