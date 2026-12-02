import { z } from 'zod';
import type { AppState, Backup, Group, Tab, UndoEntry, Widget, Workspace } from './types';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'file:', 'chrome:', 'chrome-extension:', 'about:', 'ftp:']);

export function isAllowedUrl(url: string): boolean {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

export const HIDDEN_PAGE = "Blank, New Tab and extension pages can't be added";

/** Pages that never get a tile, so they are not opened or kept from here either: blank, New Tab and extension pages. */
export function isHiddenPage(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url.trim().toLowerCase()); // the host of a chrome: address keeps its case
  } catch {
    return false;
  }
  return u.href === 'about:blank' || u.protocol === 'chrome-extension:'
    || (u.protocol === 'chrome:' && (u.hostname === 'newtab' || u.hostname === 'new-tab-page'));
}

const id = z.string().min(1);
export const groupColorSchema = z.enum(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']);
export const viewSchema = z.object({
  layout: z.enum(['list', 'grid', 'text', 'icon']),
  size: z.enum(['S', 'M', 'L']),
});
const originSchema = z.object({
  groupId: id, title: z.string(), color: groupColorSchema, kind: z.enum(['normal', 'ungrouped']), index: z.number(),
  neverSleep: z.boolean().optional(), view: viewSchema.optional(),
});
export const tabSchema = z.object({
  id, groupId: id, url: z.string(), title: z.string(),
  status: z.enum(['open', 'asleep', 'ghost', 'inactive']),
  chromeTabId: z.number().optional(), windowId: z.number().optional(),
  active: z.boolean(), pinned: z.boolean(), audible: z.boolean(), dirty: z.boolean(), neverSleep: z.boolean(),
  lastActiveAt: z.number(), origin: originSchema.optional(),
});
export const groupSchema = z.object({
  id, workspaceId: id, kind: z.enum(['normal', 'ungrouped']), title: z.string(), color: groupColorSchema,
  tabIds: z.array(id), collapsed: z.boolean(), view: viewSchema, neverSleep: z.boolean(),
});
export const linkSchema = z.object({ id, url: z.string(), title: z.string() });
const widgetBase = { id, workspaceId: id, title: z.string(), collapsed: z.boolean() };
export const widgetSchema = z.discriminatedUnion('kind', [
  z.object({ ...widgetBase, kind: z.literal('links'), links: z.array(linkSchema), view: viewSchema }),
  z.object({ ...widgetBase, kind: z.literal('note'), text: z.string() }),
  z.object({
    ...widgetBase, kind: z.literal('todo'),
    items: z.array(z.object({ id, text: z.string(), done: z.boolean() })),
  }),
]);
export const panelRefSchema = z.object({ kind: z.enum(['group', 'links', 'note', 'todo']), id });
const boardSchema = z.array(z.array(panelRefSchema));
export const workspaceSchema = z.object({
  id, name: z.string(), ungroupedId: id,
  boards: z.object({ tabs: boardSchema, frequent: boardSchema }),
  inactiveTabIds: z.array(id),
});
/** The delays a user may set, as whole numbers: [least, most, unit]. */
export const DELAY_RANGES = {
  sleepAfterMinutes: [1, 1440, 'minutes', 'Sleep after'], inactiveAfterDays: [1, 365, 'days', 'Move to Inactive after'],
} as const;

/** A whole number within its range. */
export function clampDelay(key: keyof typeof DELAY_RANGES, value: number): number {
  const [least, most] = DELAY_RANGES[key];
  return Math.min(Math.max(Math.round(value), least), most);
}

const delay = (key: keyof typeof DELAY_RANGES) => z.number().int().min(DELAY_RANGES[key][0]).max(DELAY_RANGES[key][1]);

export const settingsSchema = z.object({
  sleepEnabled: z.boolean(), sleepAfterMinutes: delay('sleepAfterMinutes'),
  inactiveEnabled: z.boolean(), inactiveAfterDays: delay('inactiveAfterDays'),
  neverSleepDomains: z.array(z.string()), syncChromeGroups: z.boolean(), pinAppTab: z.boolean(), overrideNewTab: z.boolean(),
  theme: z.enum(['system', 'light', 'dark']), accent: z.string(),
  wallpaper: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('none') }),
    z.object({ kind: z.literal('color'), color: z.string() }),
    z.object({ kind: z.literal('image') }),
  ]),
  columns: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]),
  clock: z.enum(['off', '12h', '24h']),
  googleSuggestions: z.boolean(), wallpaperDim: z.number().int().min(0).max(90), panelOpacity: z.number().int().min(40).max(100),
});
/** What the settings added since 0.1.0 are for data saved before them. */
export const SETTING_DEFAULTS = { googleSuggestions: true, wallpaperDim: 45, panelOpacity: 85 } as const;

/** Gives a raw stored state `{ settings }`, or a raw backup `{ state: { settings } }`, each setting it lacks. Keys that are there stay as they are. */
export function fillSettings(raw: unknown): void {
  if (typeof raw !== 'object' || raw === null) return;
  const r = raw as { settings?: unknown; state?: unknown };
  const holder = typeof r.state === 'object' && r.state !== null ? r.state as { settings?: unknown } : r;
  const settings = holder.settings;
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return;
  const s = settings as Record<string, unknown>;
  for (const [key, value] of Object.entries(SETTING_DEFAULTS)) if (!(key in s)) s[key] = value;
}

export const undoEntrySchema = z.object({
  id, at: z.number(), label: z.string(), kind: z.enum(['tabs', 'group', 'workspace']),
  tabs: z.array(z.object({ tab: tabSchema, index: z.number() })),
  groups: z.array(z.object({ group: groupSchema, column: z.number(), index: z.number() })),
  widgets: z.array(widgetSchema),
  workspace: z.object({ workspace: workspaceSchema, index: z.number() }).optional(),
});
export const appStateSchema = z.object({
  version: z.literal(1),
  workspaces: z.record(z.string(), workspaceSchema),
  workspaceOrder: z.array(id), activeWorkspaceId: id,
  groups: z.record(z.string(), groupSchema),
  tabs: z.record(z.string(), tabSchema),
  widgets: z.record(z.string(), widgetSchema),
  undo: z.array(undoEntrySchema).max(50),
  settings: settingsSchema,
});
export const backupSchema = z.object({
  app: z.literal('orchestab'), state: appStateSchema, wallpaper: z.string().optional(),
});

export function serializeBackup(state: AppState, wallpaper?: string): string {
  const backup: Backup = wallpaper === undefined ? { app: 'orchestab', state } : { app: 'orchestab', state, wallpaper };
  return JSON.stringify(backup);
}

/** `notes`: what was changed to make it fit, when anything was. */
type ParseResult = { ok: true; backup: Backup; notes?: string[] } | { ok: false; error: string };

/** Delays out of their range, or not whole, are brought into it. Each change is told. */
function fitDelays(raw: unknown): string[] {
  const settings = (raw as { state?: { settings?: Record<string, unknown> } } | null)?.state?.settings;
  if (typeof settings !== 'object' || settings === null) return [];
  const notes: string[] = [];
  for (const key of Object.keys(DELAY_RANGES) as (keyof typeof DELAY_RANGES)[]) {
    const value = settings[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue; // the schema refuses it
    const fitted = clampDelay(key, value);
    if (fitted === value) continue;
    const [, , unit, label] = DELAY_RANGES[key];
    notes.push(`${label} was ${value} ${unit}: ${fitted} is used.`);
    settings[key] = fitted;
  }
  return notes;
}

/** Open and asleep tabs have no real Chrome tab after an import, so they become ghosts. */
function toGhost(tab: Tab): Tab {
  if (tab.status !== 'open' && tab.status !== 'asleep') return tab;
  const { chromeTabId: _c, windowId: _w, ...rest } = tab;
  return { ...rest, status: 'ghost', active: false, audible: false, dirty: false };
}

function stripChromeFields(tab: Tab): Tab {
  const { chromeTabId: _c, windowId: _w, ...rest } = tab;
  return { ...rest, active: false, audible: false, dirty: false };
}

function cleanWidget(w: Widget): Widget {
  return w.kind === 'links' ? { ...w, links: w.links.filter((l) => isAllowedUrl(l.url)) } : w;
}

class DanglingError extends Error {}

function check(ok: boolean, what: string): void {
  if (!ok) throw new DanglingError(`Backup has a dangling reference: ${what}`);
}

function checkState(s: AppState): void {
  const wsIds = Object.keys(s.workspaces);
  check(s.workspaceOrder.length === wsIds.length && new Set(s.workspaceOrder).size === wsIds.length
    && s.workspaceOrder.every((w) => s.workspaces[w]), 'workspaceOrder');
  check(!!s.workspaces[s.activeWorkspaceId], 'activeWorkspaceId');

  const inGroups = new Map<string, string[]>();
  for (const g of Object.values(s.groups)) {
    check(!!s.workspaces[g.workspaceId], `group ${g.id} workspace`);
    for (const t of g.tabIds) {
      check(!!s.tabs[t], `group ${g.id} tab ${t}`);
      inGroups.set(t, [...(inGroups.get(t) ?? []), g.id]);
    }
  }
  const inInactive = new Map<string, number>();
  for (const ws of Object.values(s.workspaces)) {
    for (const t of ws.inactiveTabIds) {
      check(!!s.tabs[t], `workspace ${ws.id} inactive tab ${t}`);
      inInactive.set(t, (inInactive.get(t) ?? 0) + 1);
    }
  }
  for (const t of Object.values(s.tabs)) {
    check(!!s.groups[t.groupId], `tab ${t.id} group`);
    const groups = inGroups.get(t.id) ?? [];
    if (t.status === 'inactive') {
      check(groups.length === 0 && inInactive.get(t.id) === 1, `inactive tab ${t.id} membership`);
    } else {
      check(groups.length === 1 && groups[0] === t.groupId && !inInactive.has(t.id), `tab ${t.id} membership`);
    }
  }
  for (const w of Object.values(s.widgets)) check(!!s.workspaces[w.workspaceId], `widget ${w.id} workspace`);

  const placed = new Map<string, number>();
  for (const ws of Object.values(s.workspaces)) {
    check(s.groups[ws.ungroupedId]?.kind === 'ungrouped', `workspace ${ws.id} ungrouped`);
    for (const name of ['tabs', 'frequent'] as const) {
      check(ws.boards[name].length === s.settings.columns, `workspace ${ws.id} ${name} board columns`);
      for (const ref of ws.boards[name].flat()) {
        const target = ref.kind === 'group' ? s.groups[ref.id] : s.widgets[ref.id];
        check(!!target && (ref.kind === 'group' || (target as Widget).kind === ref.kind), `panel ${ref.id}`);
        check(target!.workspaceId === ws.id, `panel ${ref.id} workspace`);
        check(ref.kind === 'group' ? name === 'tabs' : ref.kind !== 'links' || name === 'frequent', `panel ${ref.id} board`);
        placed.set(ref.id, (placed.get(ref.id) ?? 0) + 1);
      }
    }
  }
  for (const id of [...Object.keys(s.groups), ...Object.keys(s.widgets)]) {
    check(placed.get(id) === 1, `panel ${id} placement`);
  }
}

function sanitize(s: AppState): AppState {
  const dropped = new Set<string>();
  const tabs: AppState['tabs'] = {};
  for (const [key, tab] of Object.entries(s.tabs)) {
    if (isAllowedUrl(tab.url)) tabs[key] = stripChromeFields(toGhost(tab));
    else dropped.add(key);
  }
  const keep = (ids: string[]) => ids.filter((i) => !dropped.has(i));
  const cleanGroup = (g: Group): Group => ({ ...g, tabIds: keep(g.tabIds) });
  const cleanWorkspace = (w: Workspace): Workspace => ({ ...w, inactiveTabIds: keep(w.inactiveTabIds) });
  const cleanUndo = (u: UndoEntry): UndoEntry => {
    const gone = new Set(dropped);
    for (const e of u.tabs) if (!isAllowedUrl(e.tab.url)) gone.add(e.tab.id);
    const without = (ids: string[]) => ids.filter((i) => !gone.has(i));
    return {
    ...u,
    tabs: u.tabs.filter((e) => isAllowedUrl(e.tab.url)).map((e) => ({ ...e, tab: stripChromeFields(toGhost(e.tab)) })),
    groups: u.groups.map((e) => ({ ...e, group: { ...e.group, tabIds: without(e.group.tabIds) } })),
    widgets: u.widgets.map(cleanWidget),
    ...(u.workspace ? { workspace: { ...u.workspace, workspace: { ...u.workspace.workspace, inactiveTabIds: without(u.workspace.workspace.inactiveTabIds) } } } : {}),
    };
  };
  return {
    ...s,
    tabs,
    groups: Object.fromEntries(Object.entries(s.groups).map(([k, g]) => [k, cleanGroup(g)])),
    workspaces: Object.fromEntries(Object.entries(s.workspaces).map(([k, w]) => [k, cleanWorkspace(w)])),
    widgets: Object.fromEntries(Object.entries(s.widgets).map(([k, w]) => [k, cleanWidget(w)])),
    undo: s.undo.map(cleanUndo),
  };
}

/** Validates a backup file. Never throws. Drops disallowed tabs and links and turns live tabs into ghosts. */
export function parseBackup(json: string): ParseResult {
  try {
    const raw: unknown = JSON.parse(json);
    fillSettings(raw);
    const notes = fitDelays(raw);
    const parsed = backupSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'This is not an Orchestab backup file.' };
    const state = sanitize(parsed.data.state as AppState);
    checkState(state);
    const { wallpaper } = parsed.data;
    const backup: Backup = { app: 'orchestab', state };
    if (wallpaper !== undefined && wallpaper.startsWith('data:image/')) backup.wallpaper = wallpaper;
    return notes.length > 0 ? { ok: true, backup, notes } : { ok: true, backup };
  } catch (e) {
    return { ok: false, error: e instanceof DanglingError ? e.message : 'The backup file could not be read.' };
  }
}


