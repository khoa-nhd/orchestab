import { DEFAULT_VIEW } from '../defaults';
import { HIDDEN_PAGE, isAllowedUrl, isHiddenPage } from '../schema';
import type { AppState, Command, Ctx, Effect, Group, Id, Tab, UndoEntry, Workspace } from '../types';
import { addPanel, clampIndex, panelAllowedOn, removePanel } from './board';
import { createGroup } from './groups';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

const MAX_UNDO = 50;

// Shared helpers

export function isLive(t: Tab): boolean {
  return t.status === 'open' || t.status === 'asleep';
}

/** Existing tabs whose status passes, each once, in the order given. */
function pickTabs(s: AppState, ids: Id[], accept: (t: Tab) => boolean): Tab[] {
  return [...new Set(ids)].flatMap((id) => {
    const t = s.tabs[id];
    return t && accept(t) ? [t] : [];
  });
}

const notInactive = (t: Tab) => t.status !== 'inactive';
const isInactive = (t: Tab) => t.status === 'inactive';

/** Snapshots of the tabs with their index, taken before anything moves. */
export function snapshotTabs(s: AppState, tabs: Tab[]): UndoEntry['tabs'] {
  return tabs.map((t) => ({ tab: structuredClone(t), index: s.groups[t.groupId]!.tabIds.indexOf(t.id) }));
}

export function pushUndo(s: AppState, ctx: Ctx, entry: Omit<UndoEntry, 'id' | 'at'>): void {
  s.undo.unshift({ id: ctx.newId(), at: ctx.now, ...entry });
  s.undo.length = Math.min(s.undo.length, MAX_UNDO);
}

/** Closes the real Chrome tabs; `tabs` are snapshots from before the change. */
export function emitClose(effects: Effect[], tabs: Tab[]): void {
  const live = tabs.filter(isLive).map((t) => structuredClone(t));
  if (live.length > 0) effects.push({ type: 'close', tabs: live });
}

/** An inactive tab must still point at an existing group, or a backup of the state would be refused. */
export function repointInactive(s: AppState): void {
  for (const ws of Object.values(s.workspaces)) {
    for (const id of ws.inactiveTabIds) {
      const t = s.tabs[id]!;
      if (!s.groups[t.groupId]) t.groupId = ws.ungroupedId;
    }
  }
}

function leaveGroup(s: AppState, t: Tab): void {
  const g = s.groups[t.groupId];
  if (g) g.tabIds = g.tabIds.filter((id) => id !== t.id);
}

function enterGroup(s: AppState, t: Tab, groupId: Id, index: number): void {
  const g = s.groups[groupId]!;
  g.tabIds.splice(clampIndex(index, g.tabIds.length), 0, t.id);
  t.groupId = groupId;
}

/** Drops every link to a real Chrome tab. */
export function detach(t: Tab): void {
  delete t.chromeTabId;
  delete t.windowId;
  t.active = false;
  t.audible = false;
  t.dirty = false;
}

// Opening

/** The New Tab page that sent the command, unless a live tab already lives in that Chrome tab. */
function freeNewTab(s: AppState, ctx: Ctx): Ctx['sender'] {
  const sender = ctx.sender;
  if (sender?.mode !== 'newtab') return undefined;
  return Object.values(s.tabs).some((t) => isLive(t) && t.chromeTabId === sender.chromeTabId) ? undefined : sender;
}

/** Gives a tab without a real Chrome tab a new one, or the sending New Tab page when it is in the foreground. */
function materialize(s: AppState, t: Tab, ctx: Ctx, effects: Effect[], foreground: boolean): void {
  const newTab = foreground ? freeNewTab(s, ctx) : undefined;
  detach(t);
  t.status = 'open';
  t.lastActiveAt = ctx.now;
  if (newTab) {
    t.chromeTabId = newTab.chromeTabId;
    t.windowId = newTab.windowId;
    t.active = true;
    effects.push({ type: 'navigate', chromeTabId: newTab.chromeTabId, tabId: t.id, url: t.url });
    return;
  }
  effects.push({
    type: 'create', tabId: t.id, url: t.url, active: foreground, ...(ctx.sender ? { windowId: ctx.sender.windowId } : {}),
  });
}

export function openTab(s: AppState, c: Cmd<'openTab'>, ctx: Ctx, effects: Effect[]): boolean {
  const t = s.tabs[c.tabId];
  if (!t) return false;
  if (isLive(t)) {
    effects.push({ type: 'activate', tab: structuredClone(t) });
    const newTab = freeNewTab(s, ctx);
    if (newTab) effects.push({ type: 'closeChromeTab', chromeTabId: newTab.chromeTabId });
    if (t.status === 'open' && t.lastActiveAt === ctx.now) return false;
    t.status = 'open';
    t.lastActiveAt = ctx.now;
    return true;
  }
  if (isInactive(t)) leaveDrawer(s, [t], ctx);
  materialize(s, t, ctx, effects, true);
  return true;
}

export function openUrl(s: AppState, c: Cmd<'openUrl'>, ctx: Ctx, effects: Effect[]): boolean {
  if (!isAllowedUrl(c.url)) {
    effects.push({ type: 'notice', message: "That address can't be opened" });
    return false;
  }
  if (isHiddenPage(c.url)) {
    effects.push({ type: 'notice', message: HIDDEN_PAGE });
    return false;
  }
  const group = (c.groupId !== undefined && s.groups[c.groupId]) || s.groups[s.workspaces[s.activeWorkspaceId]!.ungroupedId]!;
  const t: Tab = {
    id: ctx.newId(), groupId: group.id, url: c.url, title: '', status: 'open', active: false, pinned: false,
    audible: false, dirty: false, neverSleep: false, lastActiveAt: ctx.now,
  };
  s.tabs[t.id] = t;
  group.tabIds.push(t.id);
  materialize(s, t, ctx, effects, true);
  return true;
}

// Closing and sleeping

function closeLabel(tabs: Tab[]): string {
  if (tabs.length !== 1) return `Closed ${tabs.length} tabs`;
  const { title, url } = tabs[0]!;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch { /* fall back to the address itself */ }
  return `Closed ${title.trim() || host || url}`;
}

/** Removes tabs the user closed, leaving one undo entry for all of them. */
export function removeClosed(s: AppState, tabs: Tab[], ctx: Ctx): void {
  pushUndo(s, ctx, { label: closeLabel(tabs), kind: 'tabs', tabs: snapshotTabs(s, tabs), groups: [], widgets: [] });
  for (const t of tabs) {
    leaveGroup(s, t);
    delete s.tabs[t.id];
  }
}

export function closeTabs(s: AppState, c: Cmd<'closeTabs'>, ctx: Ctx, effects: Effect[]): boolean {
  const tabs = pickTabs(s, c.tabIds, notInactive);
  if (tabs.length === 0) return false;
  emitClose(effects, tabs);
  removeClosed(s, tabs, ctx);
  return true;
}

export function sleepTabs(s: AppState, c: Cmd<'sleepTabs'>, effects: Effect[]): boolean {
  const open = pickTabs(s, c.tabIds, (t) => t.status === 'open');
  const sleeping = open.filter((t) => !t.active);
  if (sleeping.length > 0) effects.push({ type: 'discard', tabs: structuredClone(sleeping) });
  if (sleeping.length < open.length) effects.push({ type: 'notice', message: "The active tab can't be put to sleep" });
  for (const t of sleeping) t.status = 'asleep';
  return sleeping.length > 0;
}

// Inactive

function stash(s: AppState, ids: Id[], effects: Effect[]): boolean {
  const tabs = pickTabs(s, ids, notInactive);
  if (tabs.length === 0) return false;
  emitClose(effects, tabs);
  const before = snapshotTabs(s, tabs); // a tab's groupId changes below, so group by where it was
  for (const groupId of new Set(before.map((e) => e.tab.groupId))) {
    const g = s.groups[groupId]!;
    const ws = s.workspaces[g.workspaceId]!;
    const leaving = before.filter((e) => e.tab.groupId === groupId).sort((a, b) => a.index - b.index);
    for (const { tab: { id }, index } of leaving) {
      const t = s.tabs[id]!;
      leaveGroup(s, t);
      detach(t);
      t.status = 'inactive';
      t.origin = { groupId, title: g.title, color: g.color, kind: g.kind, index, neverSleep: g.neverSleep, view: { ...g.view } };
      t.groupId = ws.ungroupedId; // the origin's group may disappear, Ungrouped does not
    }
    ws.inactiveTabIds.unshift(...leaving.map((e) => e.tab.id));
  }
  return true;
}

export function stashTabs(s: AppState, c: Cmd<'stashTabs'>, effects: Effect[]): boolean {
  return stash(s, c.tabIds, effects);
}

export function stashGroup(s: AppState, c: Cmd<'stashGroup'>, effects: Effect[]): boolean {
  const g = s.groups[c.id];
  if (!g || g.kind === 'ungrouped' || !stash(s, [...g.tabIds], effects)) return false;
  removePanel(s.workspaces[g.workspaceId]!, { kind: 'group', id: g.id });
  delete s.groups[g.id];
  repointInactive(s);
  return true;
}

export function stashWorkspace(s: AppState, c: Cmd<'stashWorkspace'>, effects: Effect[]): boolean {
  const ws = s.workspaces[c.id];
  if (!ws) return false;
  const ids = ws.boards.tabs.flat().flatMap((p) => (p.kind === 'group' ? s.groups[p.id]!.tabIds : []));
  return stash(s, ids, effects);
}

/** The group an inactive tab returns to, rebuilt in the workspace that holds the entry when it is gone. */
function originGroup(s: AppState, t: Tab, ws: Workspace): Group {
  const origin = t.origin;
  const existing = s.groups[origin ? origin.groupId : t.groupId];
  if (existing) return existing;
  if (!origin || origin.kind === 'ungrouped') return s.groups[ws.ungroupedId]!;
  const g: Group = {
    id: origin.groupId, workspaceId: ws.id, kind: 'normal', title: origin.title, color: origin.color,
    tabIds: [], collapsed: false, view: { ...origin.view ?? DEFAULT_VIEW }, neverSleep: origin.neverSleep ?? false,
  };
  s.groups[g.id] = g;
  addPanel(ws, 'tabs', { kind: 'group', id: g.id });
  return g;
}

function toGhost(s: AppState, t: Tab, groupId: Id, index: number, ctx: Ctx): void {
  enterGroup(s, t, groupId, index);
  detach(t);
  t.status = 'ghost';
  t.lastActiveAt = ctx.now;
  delete t.origin;
}

/**
 * Puts inactive tabs back into their groups as ghosts. Newest entries go first: each recorded index is
 * relative to the group as it was when that batch was stashed, so batches unwind like a stack.
 */
function leaveDrawer(s: AppState, tabs: Tab[], ctx: Ctx): void {
  const wanted = new Set(tabs.map((t) => t.id));
  for (const ws of Object.values(s.workspaces)) {
    const leaving = ws.inactiveTabIds.filter((id) => wanted.has(id));
    ws.inactiveTabIds = ws.inactiveTabIds.filter((id) => !wanted.has(id));
    for (const id of leaving) {
      const t = s.tabs[id]!;
      const g = originGroup(s, t, ws);
      toGhost(s, t, g.id, t.origin?.groupId === g.id ? t.origin.index : Infinity, ctx);
    }
  }
}

function newGroup(s: AppState, { workspaceId = '', column, index }: Cmd<'restoreInactive'>, ctx: Ctx): Group | undefined {
  const id = ctx.newId();
  createGroup(s, {
    type: 'createGroup', workspaceId, ...(column === undefined ? {} : { column }), ...(index === undefined ? {} : { index }),
  }, { ...ctx, newId: () => id });
  return s.groups[id];
}

export function restoreInactive(s: AppState, c: Cmd<'restoreInactive'>, ctx: Ctx, effects: Effect[]): boolean {
  const tabs = pickTabs(s, c.tabIds, isInactive);
  if (tabs.length === 0) return false;
  if (c.groupId === undefined && c.workspaceId === undefined) {
    leaveDrawer(s, tabs, ctx);
  } else {
    const group = c.groupId === undefined ? newGroup(s, c, ctx) : s.groups[c.groupId];
    if (!group) return false;
    const leaving = new Set(tabs.map((t) => t.id));
    for (const ws of Object.values(s.workspaces)) ws.inactiveTabIds = ws.inactiveTabIds.filter((id) => !leaving.has(id));
    const at = clampIndex(c.index ?? Infinity, group.tabIds.length);
    tabs.forEach((t, i) => toGhost(s, t, group.id, at + i, ctx));
  }
  if (c.open) tabs.forEach((t, i) => materialize(s, t, ctx, effects, i === 0));
  return true;
}

export function deleteInactive(s: AppState, c: Cmd<'deleteInactive'>): boolean {
  const gone = new Set(pickTabs(s, c.tabIds, isInactive).map((t) => t.id));
  if (gone.size === 0) return false;
  for (const ws of Object.values(s.workspaces)) ws.inactiveTabIds = ws.inactiveTabIds.filter((id) => !gone.has(id));
  for (const id of gone) delete s.tabs[id];
  return true;
}

// Undo

/** Re-inserts a deleted workspace with its Ungrouped group; its other panels follow in restorePanels. */
function restoreWorkspace(s: AppState, entry: UndoEntry, ctx: Ctx): Workspace | undefined {
  if (!entry.workspace) return undefined;
  const { workspace: saved, index } = entry.workspace;
  const existing = s.workspaces[saved.id];
  if (existing) return existing;
  const empty = () => Array.from({ length: s.settings.columns }, () => []);
  const ws: Workspace = { ...saved, boards: { tabs: empty(), frequent: empty() }, inactiveTabIds: [] };
  s.workspaces[ws.id] = ws;
  s.workspaceOrder.splice(clampIndex(index, s.workspaceOrder.length), 0, ws.id);
  if (s.groups[ws.ungroupedId]) ws.ungroupedId = ctx.newId(); // only a damaged import gets here
  const savedGroup = entry.groups.find((g) => g.group.id === ws.ungroupedId)?.group;
  s.groups[ws.ungroupedId] = {
    title: 'Ungrouped', color: 'grey', collapsed: false, view: { ...DEFAULT_VIEW }, neverSleep: false,
    ...savedGroup, id: ws.ungroupedId, kind: 'ungrouped', workspaceId: ws.id, tabIds: [],
  };
  return ws;
}

/** Restores the groups and widgets of a deleted workspace into `ws`, at their old places. */
function restorePanels(s: AppState, entry: UndoEntry, saved: Workspace, ws: Workspace): void {
  const placed = new Set(ws.boards.tabs.flat().concat(ws.boards.frequent.flat()).map((p) => `${p.kind}:${p.id}`));
  const waiting = new Set<string>();
  const wait = (kind: string, id: Id) => { if (!placed.has(`${kind}:${id}`)) waiting.add(`${kind}:${id}`); };
  wait('group', ws.ungroupedId);
  for (const { group } of entry.groups) {
    const existing = s.groups[group.id];
    if (!existing) {
      s.groups[group.id] = { ...group, kind: 'normal', workspaceId: ws.id, tabIds: [] };
    } else if (existing.kind === 'normal' && existing.workspaceId !== ws.id) {
      // Rebuilt elsewhere from an Inactive entry since: bring it home.
      removePanel(s.workspaces[existing.workspaceId]!, { kind: 'group', id: group.id });
      existing.workspaceId = ws.id;
    }
    if (s.groups[group.id]!.workspaceId === ws.id) wait('group', group.id);
  }
  for (const w of entry.widgets) {
    if (s.widgets[w.id]) continue;
    s.widgets[w.id] = { ...w, workspaceId: ws.id };
    wait(w.kind, w.id);
  }
  for (const name of ['tabs', 'frequent'] as const) {
    saved.boards[name].forEach((cells, column) => {
      for (const ref of cells) {
        if (panelAllowedOn(ref.kind, name) && waiting.delete(`${ref.kind}:${ref.id}`)) addPanel(ws, name, { ...ref }, column);
      }
    });
  }
  // Anything the saved boards did not mention still needs a place.
  for (const { group } of entry.groups) if (waiting.delete(`group:${group.id}`)) addPanel(ws, 'tabs', { kind: 'group', id: group.id });
  for (const w of entry.widgets) {
    if (waiting.delete(`${w.kind}:${w.id}`)) addPanel(ws, w.kind === 'links' ? 'frequent' : 'tabs', { kind: w.kind, id: w.id });
  }
  if (waiting.delete(`group:${ws.ungroupedId}`)) addPanel(ws, 'tabs', { kind: 'group', id: ws.ungroupedId });
}

/** Restores deleted groups; a group whose workspace is gone goes to the active one. */
function restoreGroups(s: AppState, entry: UndoEntry): void {
  for (const { group, column, index } of entry.groups) {
    if (s.groups[group.id]) continue;
    const ws = s.workspaces[group.workspaceId] ?? s.workspaces[s.activeWorkspaceId]!;
    s.groups[group.id] = { ...group, kind: 'normal', workspaceId: ws.id, tabIds: [] };
    addPanel(ws, 'tabs', { kind: 'group', id: group.id }, column, index);
  }
}

/** Brings the entry's tabs back; tabs that still exist are moved, never duplicated. */
function restoreTabs(s: AppState, entry: UndoEntry, home: Workspace, ctx: Ctx): Id[] {
  const toGroup: { id: Id; groupId: Id; index: number }[] = [];
  const toDrawer: { id: Id; index: number }[] = [];
  const missing: Id[] = [];
  const seen = new Set<Id>();
  for (const { tab, index } of entry.tabs) {
    if (seen.has(tab.id)) continue;
    seen.add(tab.id);
    const wasInactive = tab.status === 'inactive';
    const existing = s.tabs[tab.id];
    if (existing) {
      // Already back through another undo, or put into or taken out of Inactive since: leave it where it is.
      if (entry.kind === 'tabs' || wasInactive !== (existing.status === 'inactive')) continue;
    } else {
      const t = structuredClone(tab);
      detach(t);
      if (!wasInactive) {
        t.status = 'ghost';
        t.lastActiveAt = ctx.now;
        delete t.origin;
      }
      s.tabs[t.id] = t;
      missing.push(t.id);
    }
    if (wasInactive) toDrawer.push({ id: tab.id, index });
    else toGroup.push({ id: tab.id, groupId: tab.groupId, index });
  }
  const moving = new Set([...toGroup, ...toDrawer].map((e) => e.id));
  for (const g of Object.values(s.groups)) g.tabIds = g.tabIds.filter((id) => !moving.has(id));
  for (const ws of Object.values(s.workspaces)) ws.inactiveTabIds = ws.inactiveTabIds.filter((id) => !moving.has(id));
  const fallback = s.workspaces[s.activeWorkspaceId]!.ungroupedId;
  for (const { id, groupId, index } of toGroup.sort((a, b) => a.index - b.index)) {
    if (s.groups[groupId]) enterGroup(s, s.tabs[id]!, groupId, index);
    else enterGroup(s, s.tabs[id]!, fallback, Infinity);
  }
  for (const { id, index } of toDrawer.sort((a, b) => a.index - b.index)) {
    home.inactiveTabIds.splice(clampIndex(index, home.inactiveTabIds.length), 0, id);
    s.tabs[id]!.groupId = home.ungroupedId;
  }
  return missing;
}

export function undo(s: AppState, c: Cmd<'undo'>, ctx: Ctx, effects: Effect[]): boolean {
  const at = c.entryId === undefined ? 0 : s.undo.findIndex((u) => u.id === c.entryId);
  const entry = s.undo[at];
  if (!entry) return false;
  s.undo.splice(at, 1);
  const ws = restoreWorkspace(s, entry, ctx);
  if (ws) restorePanels(s, entry, entry.workspace!.workspace, ws);
  else restoreGroups(s, entry);
  const restored = restoreTabs(s, entry, ws ?? s.workspaces[s.activeWorkspaceId]!, ctx);
  if (entry.kind === 'tabs' && entry.tabs.length === 1 && restored.length === 1) {
    const t = s.tabs[restored[0]!]!;
    if (t.status === 'ghost') {
      t.status = 'open';
      effects.push({ type: 'create', tabId: t.id, url: t.url, active: false });
    }
  }
  return true;
}
