import { detach, isLive, removeClosed } from './commands/lifecycle';
import { isAllowedUrl } from './schema';
import type { AppState, Ctx, Effect, GroupColor, Id, Result, Tab } from './types';

export interface SnapTab {
  chromeTabId: number; windowId: number; index: number; url: string; title: string; active: boolean;
  pinned: boolean; audible: boolean; discarded: boolean; chromeGroupId: number /* -1 none */; openerTabId?: number;
}
export interface SnapGroup { chromeGroupId: number; windowId: number; title: string; color: GroupColor; collapsed: boolean }
export interface Snapshot { tabs: SnapTab[]; groups: SnapGroup[] }
export interface IngestInfo {
  closedByUser: number[]; replaced: [oldId: number, newId: number][]; startup: boolean;
  /** Put reconnected tabs to sleep, if sleep is on; defaults to `startup`. */
  sleepRestored?: boolean;
  /** Chrome tabs now showing a page the caller filters out of the snapshot. */
  hidden?: number[];
  /** Ghost tiles waiting for their tab (since the session began, or since their window closed): a tab with their address takes them over at any time, one in a Chrome group of the same title first. */
  prior?: Id[];
}

/** Pages that never get a tile: the app itself, Chrome's New Tab pages and tabs without an address. */
export function isHiddenUrl(url: string, extensionOrigin: string): boolean {
  const origin = extensionOrigin.replace(/\/$/, '');
  return url === '' || url === 'about:blank' || /^chrome:\/\/(newtab|new-tab-page)(\/|$)/.test(url)
    || url === origin || url.startsWith(`${origin}/`);
}

/** The tile outlives its real tab. It keeps the chromeTabId, so that the tab can be recognised if it is still there. */
function toGhost(t: Tab): void {
  const { chromeTabId } = t;
  detach(t);
  if (chromeTabId !== undefined) t.chromeTabId = chromeTabId;
  t.status = 'ghost';
}

/** At the start of a browser session no tile has a real tab yet. */
export function beginSession(state: AppState): AppState {
  if (!Object.values(state.tabs).some(isLive)) return state;
  const draft = structuredClone(state);
  for (const t of Object.values(draft.tabs)) if (isLive(t)) toGhost(t);
  return draft;
}

/** Every tab that is not inactive, in workspace, board and tab order. */
export function tabsInOrder(s: AppState): Tab[] {
  return s.workspaceOrder
    .flatMap((id) => s.workspaces[id]!.boards.tabs.flat())
    .flatMap((ref) => (ref.kind === 'group' ? s.groups[ref.id]!.tabIds : []))
    .map((id) => s.tabs[id]!);
}

/** The snapshot tabs that count, by chromeTabId; the first of duplicates wins. */
function usableTabs(snap: Snapshot, excluded: Set<number>): Map<number, SnapTab> {
  const byId = new Map<number, SnapTab>();
  for (const st of snap.tabs) {
    if (!excluded.has(st.chromeTabId) && !byId.has(st.chromeTabId)) byId.set(st.chromeTabId, st);
  }
  return byId;
}

/** Gives tiles their replaced ids, in event order. */
function applyReplaced(tabs: Tab[], replaced: IngestInfo['replaced']): void {
  const holder = (id: number, live: boolean) => tabs.find((t) => t.chromeTabId === id && isLive(t) === live);
  for (const [oldId, newId] of replaced) {
    if (oldId === newId) continue;
    const t = holder(oldId, true) ?? holder(oldId, false);
    if (!t || holder(newId, true)) continue; // another tile already lives in the new tab
    for (const other of tabs) if (other.chromeTabId === newId) delete other.chromeTabId;
    t.chromeTabId = newId;
  }
}

interface MatchInput { tabs: Tab[]; snapTabs: Map<number, SnapTab>; startup: boolean }

/** Pairs tiles with snapshot tabs, each at most once. */
function matchTabs(s: AppState, snap: Snapshot, { tabs, snapTabs, startup }: MatchInput): Map<Tab, SnapTab> {
  const pairs = new Map<Tab, SnapTab>();
  const taken = new Set<SnapTab>();
  const pair = (t: Tab, st: SnapTab) => {
    pairs.set(t, st);
    taken.add(st);
  };
  const live = tabs.filter(isLive);
  const ghosts = tabs.filter((t) => !isLive(t));

  // By chromeTabId. A live tile's id is from this session (see beginSession); a ghost's may have been reused.
  for (const t of [...live, ...ghosts]) {
    const st = t.chromeTabId === undefined ? undefined : snapTabs.get(t.chromeTabId);
    if (!st || taken.has(st)) continue;
    if (isLive(t) || st.url === t.url) pair(t, st);
  }
  if (!startup) return pairs;

  // By address. Tiles missing from this very snapshot come last: they only keep a duplicate from being made.
  const titles = new Map(snap.groups.map((g) => [g.chromeGroupId, g.title]));
  const pairByUrl = (pool: Tab[], sameGroupTitle: boolean) => {
    for (const st of snapTabs.values()) {
      if (taken.has(st)) continue;
      const t = pool.find((c) => !pairs.has(c) && c.url === st.url
        && (!sameGroupTitle || s.groups[c.groupId]!.title === titles.get(st.chromeGroupId)));
      if (t) pair(t, st);
    }
  };
  for (const pool of [ghosts, live]) {
    pairByUrl(pool, true);
    pairByUrl(pool, false);
  }
  return pairs;
}

/** Makes a tile show what its real tab shows. */
function follow(t: Tab, st: SnapTab, now: number): void {
  if (st.url !== t.url) t.dirty = false;
  if (isAllowedUrl(st.url)) {
    t.url = st.url;
    if (st.title !== '') t.title = st.title;
  }
  if (st.active !== t.active) t.lastActiveAt = now;
  t.active = st.active;
  t.status = st.discarded ? 'asleep' : 'open';
  t.chromeTabId = st.chromeTabId;
  t.windowId = st.windowId;
  t.pinned = st.pinned;
  t.audible = st.audible;
}

function importTab(s: AppState, st: SnapTab, groupId: Id, ctx: Ctx): Tab {
  const t: Tab = {
    id: ctx.newId(), groupId, url: st.url, title: st.title, status: st.discarded ? 'asleep' : 'open',
    chromeTabId: st.chromeTabId, windowId: st.windowId, active: st.active, pinned: st.pinned, audible: st.audible,
    dirty: false, neverSleep: false, lastActiveAt: ctx.now,
  };
  s.tabs[t.id] = t;
  s.groups[groupId]!.tabIds.push(t.id);
  return t;
}

/** Ingest changes tabs only (membership follows from them), and never a tab's origin. */
function sameTabs(a: AppState, b: AppState): boolean {
  const ids = Object.keys(a.tabs);
  return ids.length === Object.keys(b.tabs).length && ids.every((id) => {
    const x = a.tabs[id]!;
    const y = b.tabs[id];
    if (!y) return false;
    const keys = [...Object.keys(x), ...Object.keys(y)] as (keyof Tab)[];
    return keys.every((k) => k === 'origin' || x[k] === y[k]);
  });
}

/**
 * Brings the state in line with what Chrome shows. Pure; no change returns the identical state object.
 * A tile is removed only when the user closed its tab; a tile whose tab is merely absent becomes a ghost.
 */
export function ingest(state: AppState, snap: Snapshot, info: IngestInfo, ctx: Ctx): Result {
  const s = structuredClone(state);
  const tabs = tabsInOrder(s);
  const closed = new Set(info.closedByUser);
  const hidden = new Set(info.hidden);
  applyReplaced(tabs, info.replaced);

  const leaveChrome = (t: Tab) => {
    if (t.active) t.lastActiveAt = ctx.now;
    toGhost(t);
  };
  for (const t of tabs) {
    if (t.chromeTabId === undefined || !hidden.has(t.chromeTabId)) continue;
    if (isLive(t)) leaveChrome(t);
    delete t.chromeTabId;
  }
  // A closed id never comes back within a session, so a snapshot that still lists it is out of date.
  const gone = tabs.filter((t) => isLive(t) && t.chromeTabId !== undefined && closed.has(t.chromeTabId));
  if (gone.length > 0) removeClosed(s, gone, ctx);

  const remaining = tabs.filter((t) => s.tabs[t.id]);
  const snapTabs = usableTabs(snap, new Set([...closed, ...hidden]));
  const pairs = matchTabs(s, snap, { tabs: remaining, snapTabs, startup: info.startup });
  const restored: Tab[] = [];
  const lost = new Set<Tab>(); // real tabs that are gone from this snapshot
  for (const t of remaining) {
    const st = pairs.get(t);
    if (st) {
      follow(t, st, ctx.now);
      const wasGhost = state.tabs[t.id]!.status === 'ghost';
      if (wasGhost && !st.active && !st.discarded && !st.audible) restored.push(t);
    } else if (isLive(t)) {
      if (t.chromeTabId !== undefined) lost.add(t);
      leaveChrome(t);
    }
  }

  const prior = new Set(info.prior);
  const byChromeId = new Map(remaining.filter(isLive).map((t) => [t.chromeTabId!, t]));
  const matched = new Set(pairs.values());
  for (const st of snapTabs.values()) {
    if (matched.has(st) || !isAllowedUrl(st.url)) continue;
    // After a restart or crash Chrome may bring its tabs back late (the user presses Restore): such a tab takes the
    // waiting tile again instead of a second tile appearing next to it. The same holds for a tab that returns under a
    // new id before anything saw the old one leave.
    const candidates = remaining.filter((t) => t.status === 'ghost' && (prior.has(t.id) || lost.has(t)) && t.url === st.url);
    const title = snap.groups.find((g) => g.chromeGroupId === st.chromeGroupId)?.title;
    const waiting = candidates.find((t) => s.groups[t.groupId]!.title === title) ?? candidates[0];
    if (waiting) {
      follow(waiting, st, ctx.now);
      byChromeId.set(st.chromeTabId, waiting);
      continue;
    }
    const opener = st.openerTabId === undefined ? undefined : byChromeId.get(st.openerTabId);
    const groupId = opener ? opener.groupId : s.workspaces[s.activeWorkspaceId]!.ungroupedId;
    byChromeId.set(st.chromeTabId, importTab(s, st, groupId, ctx));
  }
  // An id that another tile now lives in says nothing about a ghost any more.
  for (const t of remaining) {
    if (!isLive(t) && t.chromeTabId !== undefined && byChromeId.has(t.chromeTabId)) delete t.chromeTabId;
  }

  const effects: Effect[] = [];
  if ((info.sleepRestored ?? info.startup) && s.settings.sleepEnabled && restored.length > 0) {
    effects.push({ type: 'discard', tabs: structuredClone(restored) });
  }
  return { state: sameTabs(state, s) ? state : s, effects };
}
