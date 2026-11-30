import { createGroup, updateGroup } from './commands/groups';
import { isLive } from './commands/lifecycle';
import { moveTabs } from './commands/tabs';
import type { SnapGroup, Snapshot, SnapTab } from './ingest';
import type { AppState, Ctx, Group, GroupColor, Id, Tab } from './types';

/** What both sides agreed on at the last sync. Session-scoped, not part of AppState. */
export interface SyncMemory {
  bindings: Record<number, { groupId: Id; windowId: number; title: string; color: GroupColor }>; // by chromeGroupId
  membership: Record<number, number>; // chromeTabId -> chromeGroupId or -1 at last sync
  order: Record<number, number[]>; // chromeGroupId -> chromeTabIds at last sync
  windows: Record<number, number>; // chromeTabId -> windowId at last sync
}
export type SyncOp =
  | { type: 'group'; chromeTabIds: number[]; windowId: number; groupId: Id; chromeGroupId?: number }
  | { type: 'ungroup'; chromeTabIds: number[] }
  | { type: 'update'; chromeGroupId: number; title?: string; color?: GroupColor; collapsed?: boolean }
  | { type: 'order'; chromeGroupId: number; chromeTabIds: number[] };
type GroupOp = Extract<SyncOp, { type: 'group' }>;

export const emptyMemory: SyncMemory = { bindings: {}, membership: {}, order: {}, windows: {} };

const NONE = -1;

/**
 * Records a Chrome group the engine made for a `group` op without a chromeGroupId. Its order stays unknown: Chrome
 * keeps the tabs in strip order, so the next merge still has to push the app's order.
 */
export function recordCreated(
  mem: SyncMemory, groupId: Id, windowId: number, chromeGroupId: number, chromeTabIds: number[], title: string, color: GroupColor,
): SyncMemory {
  const all = (value: number) => Object.fromEntries(chromeTabIds.map((id) => [id, value]));
  return {
    bindings: { ...mem.bindings, [chromeGroupId]: { groupId, windowId, title, color } },
    membership: { ...mem.membership, ...all(chromeGroupId) },
    order: { ...mem.order, [chromeGroupId]: [] },
    windows: { ...mem.windows, ...all(windowId) },
  };
}

/** A tile with its real tab. */
interface Pair { st: SnapTab; t: Tab }

interface Merge {
  s: AppState; changed: boolean; mem: SyncMemory; appWins: boolean;
  groups: SnapGroup[]; // by id
  tabs: SnapTab[]; // of known groups, in strip order
  pairs: Pair[]; // in strip order, pinned tabs included
  bound: Map<number, Id>; // chromeGroupId -> app group, which may be gone by now
}

function begin(state: AppState, snap: Snapshot, mem: SyncMemory, appWins: boolean): Merge {
  const s = structuredClone(state);
  const groups = [...new Map(snap.groups.map((g) => [g.chromeGroupId, g])).values()].sort((a, b) => a.chromeGroupId - b.chromeGroupId);
  const known = new Set([NONE, ...groups.map((g) => g.chromeGroupId)]);
  const first = new Map<number, SnapTab>();
  for (const st of snap.tabs) if (!first.has(st.chromeTabId)) first.set(st.chromeTabId, st);
  const tabs = [...first.values()]
    .filter((st) => known.has(st.chromeGroupId))
    .sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  const byChromeId = new Map(Object.values(s.tabs).filter(isLive).map((t) => [t.chromeTabId, t]));
  const pairs = tabs.flatMap((st) => {
    const t = byChromeId.get(st.chromeTabId);
    return t ? [{ st, t }] : [];
  });
  const bound = new Map(groups.flatMap((g) => {
    const b = mem.bindings[g.chromeGroupId];
    return b ? [[g.chromeGroupId, b.groupId] as const] : [];
  }));
  return { s, changed: false, mem, appWins, groups, tabs, pairs, bound };
}

/** The living app group a Chrome group is bound to. */
function appGroup(m: Merge, chromeGroupId: number): Group | undefined {
  const id = m.bound.get(chromeGroupId);
  return id === undefined ? undefined : m.s.groups[id];
}

/** Titles and colors changed in Chrome since the last sync; the lowest chromeGroupId wins. */
function adoptTitles(m: Merge): void {
  for (const field of ['title', 'color'] as const) {
    const done = new Set<Id>();
    for (const g of m.groups) {
      const app = appGroup(m, g.chromeGroupId);
      if (!app || done.has(app.id) || m.mem.bindings[g.chromeGroupId]![field] === g[field]) continue;
      done.add(app.id);
      if (updateGroup(m.s, { type: 'updateGroup', id: app.id, patch: { [field]: g[field] } })) m.changed = true;
    }
  }
}

/** Every normal group, the active workspace first. */
function groupsInOrder(s: AppState): Group[] {
  return [s.activeWorkspaceId, ...s.workspaceOrder.filter((id) => id !== s.activeWorkspaceId)]
    .flatMap((id) => s.workspaces[id]!.boards.tabs.flat())
    .flatMap((ref) => (ref.kind === 'group' && s.groups[ref.id]!.kind === 'normal' ? [s.groups[ref.id]!] : []));
}

interface Unbound { g: SnapGroup; pairs: Pair[]; candidates: Group[] }

/** The Chrome groups that need an app group, with those of the same title and color. */
function unboundGroups(m: Merge): Unbound[] {
  return m.groups.flatMap((g) => {
    const pairs = m.pairs.filter((p) => p.st.chromeGroupId === g.chromeGroupId);
    if (m.bound.has(g.chromeGroupId) || pairs.length === 0) return [];
    // Tabs that were here at the last sync already are only waiting to be moved out: their op has failed.
    const leaving = pairs.every(({ st, t }) => m.mem.membership[st.chromeTabId] === g.chromeGroupId
      && (!m.appWins || m.s.groups[t.groupId]!.kind === 'normal'));
    if (leaving) return [];
    return [{ g, pairs, candidates: groupsInOrder(m.s).filter((c) => c.title === g.title && c.color === g.color) }];
  });
}

/** Binds every Chrome group that is not bound yet, making an app group for it when there is none. */
function bindNew(m: Merge, ctx: Ctx): void {
  const unbound = unboundGroups(m);
  for (const { g, pairs, candidates } of unbound) {
    const count = (c: Group) => pairs.filter((p) => p.t.groupId === c.id).length;
    const most = Math.max(0, ...candidates.map(count));
    const match = most > 0 ? candidates.find((c) => count(c) === most) : undefined;
    if (match) m.bound.set(g.chromeGroupId, match.id);
  }
  for (const { g, pairs, candidates } of unbound) {
    if (m.bound.has(g.chromeGroupId)) continue;
    const here = new Set(m.groups.filter((o) => o.windowId === g.windowId).map((o) => m.bound.get(o.chromeGroupId)));
    const match = g.title === '' ? undefined : candidates.find((c) => !here.has(c.id));
    if (match) {
      m.bound.set(g.chromeGroupId, match.id);
      continue;
    }
    // When the app wins, tabs of normal groups leave again: only Ungrouped ones make it a group of its own.
    if (m.appWins && pairs.every((p) => m.s.groups[p.t.groupId]!.kind === 'normal')) continue;
    const before = new Set(Object.keys(m.s.groups));
    createGroup(m.s, { type: 'createGroup', workspaceId: m.s.activeWorkspaceId, title: g.title, color: g.color }, ctx);
    m.bound.set(g.chromeGroupId, Object.keys(m.s.groups).find((id) => !before.has(id))!);
    m.changed = true;
  }
}

/** The group the tile belongs in because of what happened in Chrome since the last sync, if anything did. */
function chromeChoice(m: Merge, { st, t }: Pair): Id | undefined {
  const was = m.mem.membership[st.chromeTabId];
  const tileGroup = m.s.groups[t.groupId]!;
  if (st.chromeGroupId === NONE) {
    const left = was === undefined ? undefined : m.mem.bindings[was];
    const from = left && m.s.groups[left.groupId];
    const sameWindow = (m.mem.windows[st.chromeTabId] ?? st.windowId) === st.windowId; // a move drops the group by itself
    if (!from || !sameWindow || m.appWins || st.pinned || tileGroup.kind === 'ungrouped') return undefined;
    return m.s.workspaces[from.workspaceId]!.ungroupedId;
  }
  const target = appGroup(m, st.chromeGroupId);
  if (!target) return undefined;
  if (m.appWins) return tileGroup.kind === 'ungrouped' ? target.id : undefined;
  if (was === undefined) return target.id;
  // A group it was in without a binding is one the app wanted it out of; else Chrome moved it only if the app group differs.
  const unchanged = was === st.chromeGroupId || m.mem.bindings[was]?.groupId === target.id;
  return unchanged ? undefined : target.id;
}

/** Moves tiles after Chrome. Returns the tabs whose place in their group is Chrome's to say. */
function adoptMembership(m: Merge): Set<number> {
  const joined = new Set<number>();
  for (const pair of m.pairs) {
    const groupId = chromeChoice(m, pair);
    if (groupId === undefined) continue;
    const { st, t } = pair;
    if (t.groupId !== groupId && moveTabs(m.s, { type: 'moveTabs', tabIds: [t.id], groupId, index: Infinity })) m.changed = true;
    if (st.chromeGroupId !== NONE) joined.add(st.chromeTabId);
  }
  return joined;
}

/** A group's live tiles, each with the ghosts that follow it; the first block holds the ghosts before any of them. */
function blocksOf(s: AppState, g: Group): Id[][] {
  const blocks: Id[][] = [[]];
  for (const id of g.tabIds) {
    if (isLive(s.tabs[id]!)) blocks.push([id]);
    else blocks.at(-1)!.push(id);
  }
  return blocks;
}

const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const only = <T>(list: readonly T[], wanted: readonly T[]): T[] => list.filter((x) => wanted.includes(x));

/** Takes over Chrome's order: of all its tabs if the user rearranged them there, else the place of those that joined. */
function adoptOrder(m: Merge, joined: Set<number>): void {
  for (const { chromeGroupId } of m.groups) {
    const app = appGroup(m, chromeGroupId);
    if (!app) continue;
    const pairs = m.pairs.filter((p) => p.st.chromeGroupId === chromeGroupId && p.t.groupId === app.id);
    const wanted = pairs.map((p) => p.t.id);
    const inChrome = pairs.map((p) => p.st.chromeTabId);
    const remembered = m.mem.order[chromeGroupId] ?? [];
    let blocks = blocksOf(m.s, app);
    const isMember = (b: Id[]) => b[0] !== undefined && wanted.includes(b[0]);
    if (!m.appWins && !same(only(remembered, inChrome), only(inChrome, remembered))) {
      const byTile = new Map(blocks.map((b) => [b[0], b]));
      let next = 0;
      blocks = blocks.map((b) => (isMember(b) ? byTile.get(wanted[next++])! : b)); // other live tiles keep their slots
    } else {
      pairs.forEach(({ st, t }, i) => {
        if (!joined.has(st.chromeTabId)) return;
        const previous = wanted[i - 1];
        const members = blocks.filter(isMember).map((b) => b[0]);
        if (members[members.indexOf(t.id) - 1] === previous) return;
        const [block] = blocks.splice(blocks.findIndex((b) => b[0] === t.id), 1);
        const at = previous === undefined ? blocks.findIndex(isMember) : blocks.findIndex((b) => b[0] === previous) + 1;
        blocks.splice(at, 0, block!);
      });
    }
    const tabIds = blocks.flat();
    if (same(tabIds, app.tabIds)) continue;
    app.tabIds = tabIds;
    m.changed = true;
  }
}

const NEW = -2; // in a group that is yet to be created

interface Plan { ops: SyncOp[]; after: Map<number, number>; vanished: Set<number> }

/** One op per app group and window for the tabs Chrome has to group, addressed to the bigger Chrome group there. */
function planJoins(m: Merge): GroupOp[] {
  const joins = new Map<string, GroupOp>();
  const byTile = new Map(m.pairs.map((p) => [p.t.id, p.st]));
  for (const g of groupsInOrder(m.s)) {
    for (const st of g.tabIds.flatMap((id) => byTile.get(id) ?? [])) {
      if (st.pinned || appGroup(m, st.chromeGroupId) === g) continue;
      const key = `${st.windowId} ${g.id}`;
      const op = joins.get(key) ?? { type: 'group', chromeTabIds: [], windowId: st.windowId, groupId: g.id };
      op.chromeTabIds.push(st.chromeTabId);
      joins.set(key, op);
    }
  }
  const leaving = new Set([...joins.values()].flatMap((op) => op.chromeTabIds));
  const size = (id: number) => m.tabs.filter((st) => st.chromeGroupId === id && !leaving.has(st.chromeTabId)).length;
  for (const op of joins.values()) {
    const [best] = m.groups
      .filter((g) => g.windowId === op.windowId && m.bound.get(g.chromeGroupId) === op.groupId)
      .sort((a, b) => size(b.chromeGroupId) - size(a.chromeGroupId));
    if (best) op.chromeGroupId = best.chromeGroupId;
  }
  return [...joins.values()];
}

/** Groups and ungroups tabs so that Chrome's membership becomes the app's. */
function planMembership(m: Merge): Plan {
  const after = new Map(m.tabs.map((st) => [st.chromeTabId, st.chromeGroupId]));
  const vanished = new Set<number>();
  const drains = (ids: number[]) => [...new Set(ids.map((id) => after.get(id)!))]
    .filter((g) => g >= 0 && [...after].every(([id, at]) => at !== g || ids.includes(id)));
  const run = (op: SyncOp, ids: number[], target: number) => {
    for (const g of drains(ids)) vanished.add(g);
    for (const id of ids) after.set(id, target);
    ops.push(op);
  };
  const ops: SyncOp[] = [];
  // A group whose last tab leaves is gone, so tabs join it first. In a cycle one of the groups has to be made anew.
  const waiting = planJoins(m);
  while (waiting.length > 0) {
    const targets = new Set(waiting.map((op) => op.chromeGroupId));
    const i = Math.max(0, waiting.findIndex((op) => !drains(op.chromeTabIds).some((g) => targets.has(g))));
    const op = waiting.splice(i, 1)[0]!;
    run(op, op.chromeTabIds, op.chromeGroupId ?? NEW);
    for (const other of waiting) if (other.chromeGroupId !== undefined && vanished.has(other.chromeGroupId)) delete other.chromeGroupId;
  }
  const leaving = m.pairs.filter(({ st, t }) => st.chromeGroupId !== NONE && m.s.groups[t.groupId]!.kind === 'ungrouped');
  const chromeTabIds = leaving.map((p) => p.st.chromeTabId);
  if (chromeTabIds.length > 0) run({ type: 'ungroup', chromeTabIds }, chromeTabIds, NONE);
  return { ops, after, vanished };
}

/** Titles, colors and, after a workspace change, what is collapsed. */
function planUpdates(m: Merge, { after, vanished }: Plan, workspaceChanged: boolean): SyncOp[] {
  return m.groups.flatMap((g): SyncOp[] => {
    const app = appGroup(m, g.chromeGroupId);
    if (!app || vanished.has(g.chromeGroupId)) return [];
    const changes: { title?: string; color?: GroupColor; collapsed?: boolean } = {};
    if (app.title !== g.title) changes.title = app.title;
    if (app.color !== g.color) changes.color = app.color;
    const collapsed = app.workspaceId !== m.s.activeWorkspaceId;
    const holdsActive = m.tabs.some((st) => st.active && after.get(st.chromeTabId) === g.chromeGroupId);
    if (workspaceChanged && g.collapsed !== collapsed && !(collapsed && holdsActive)) changes.collapsed = collapsed;
    return Object.keys(changes).length > 0 ? [{ type: 'update', chromeGroupId: g.chromeGroupId, ...changes }] : [];
  });
}

/** The app's order of a Chrome group's tabs, as it will be after the membership ops. */
function appOrder(m: Merge, chromeGroupId: number, after: Plan['after']): number[] {
  const inGroup = new Map(m.pairs.filter((p) => after.get(p.st.chromeTabId) === chromeGroupId).map((p) => [p.t.id, p.st.chromeTabId]));
  return appGroup(m, chromeGroupId)?.tabIds.flatMap((id) => inGroup.get(id) ?? []) ?? [];
}

function planOrder(m: Merge, { after }: Plan): SyncOp[] {
  return m.groups.flatMap(({ chromeGroupId }): SyncOp[] => {
    const chromeTabIds = appOrder(m, chromeGroupId, after);
    if (chromeTabIds.length < 2) return [];
    // Where Chrome puts a tab that joins is not known: such a tab is missing here, so the lists differ.
    const inChrome = only(m.tabs.filter((st) => st.chromeGroupId === chromeGroupId).map((st) => st.chromeTabId), chromeTabIds);
    return same(chromeTabIds, inChrome) ? [] : [{ type: 'order', chromeGroupId, chromeTabIds }];
  });
}

/** What both sides will agree on once the ops have run. */
function remember(m: Merge, { after, vanished }: Plan): SyncMemory {
  const next: SyncMemory = { bindings: {}, membership: {}, order: {}, windows: {} };
  for (const g of m.groups) {
    const groupId = m.bound.get(g.chromeGroupId);
    if (groupId === undefined) continue;
    // Stays bound until Chrome stops listing it: a tab without a tile may keep it alive, even for a deleted app group.
    const { title, color } = (!vanished.has(g.chromeGroupId) && m.s.groups[groupId]) || g;
    next.bindings[g.chromeGroupId] = { groupId, windowId: g.windowId, title, color };
    next.order[g.chromeGroupId] = appOrder(m, g.chromeGroupId, after);
  }
  for (const { st } of m.pairs) {
    const chromeGroupId = after.get(st.chromeTabId)!;
    next.membership[st.chromeTabId] = chromeGroupId === NEW ? st.chromeGroupId : chromeGroupId; // until recordCreated
    next.windows[st.chromeTabId] = st.windowId;
  }
  return next;
}

/**
 * Three-way merge of app groups and Chrome tab groups; run after ingest with the same snapshot. Pure. For each of
 * name, color, membership and in-group order: what Chrome changed since `mem` is adopted, any other difference
 * becomes an op. No change returns the identical state object.
 */
export function mergeGroups(
  state: AppState, snap: Snapshot, mem: SyncMemory, ctx: Ctx, opts: { appWins?: boolean; workspaceChanged?: boolean } = {},
): { state: AppState; ops: SyncOp[]; mem: SyncMemory } {
  const m = begin(state, snap, mem, opts.appWins ?? false);
  if (!m.appWins) adoptTitles(m);
  bindNew(m, ctx);
  adoptOrder(m, adoptMembership(m));
  const plan = planMembership(m);
  const ops = [...plan.ops, ...planUpdates(m, plan, opts.workspaceChanged ?? false), ...planOrder(m, plan)];
  return { state: m.changed ? m.s : state, ops, mem: remember(m, plan) };
}
