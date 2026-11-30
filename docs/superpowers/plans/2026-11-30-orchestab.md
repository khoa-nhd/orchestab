# Orchestab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Orchestab, a premium start page that shows, switches, arranges, sleeps and parks every Chrome tab, as an unpacked extension and as a plain web page.

**Architecture:** A pure core (`src/core`) owns the state: `apply(state, command)` returns a new state plus a list of effects, and `ingest(state, snapshot)` folds what Chrome reports back in. In the extension, the service worker is the only writer and runs every mutation through one serial queue; the React UI sends commands and renders `chrome.storage`. The web build runs the same core and UI over a `WebHost` that uses `localStorage` and `window.open`.

**Tech Stack:** React 19, TypeScript (strict), Vite, Vitest + Testing Library + jsdom, Playwright (Chromium), dnd-kit, zod, lucide-react, @fontsource-variable/inter.

**Spec:** `docs/superpowers/specs/2026-11-30-orchestab-design.md`

## Global Constraints

- Manifest V3, desktop Chrome only, `minimum_chrome_version: "140"`, `"incognito": "not_allowed"`.
- Permissions, exactly: `tabs`, `tabGroups`, `storage`, `unlimitedStorage`, `alarms`, `scripting`, `favicon`; `host_permissions: ["<all_urls>"]` (only for the unsaved-text flag).
- No network requests by Orchestab itself: no analytics, remote fonts or third-party favicon service. Extension favicons use `_favicon/`; web favicons use `<origin>/favicon.ico`, falling back to a letter avatar.
- Never read, store or transmit page text; only the boolean `dirty` flag.
- UI copy is English only. Product name is "Orchestab".
- Defaults: sleep on, **30 minutes**; Inactive on, **7 days**; Chrome group sync on; pinned app tab on; New Tab override on; Frequent closed on every page load.
- Group colors, exactly Chrome's 9: `grey blue red yellow green pink purple cyan orange`.
- `src/core` imports neither `chrome`, `window` nor React.
- Only `http:`, `https:`, `file:`, `chrome:`, `chrome-extension:`, `about:` and `ftp:` URLs may enter the state. The web build additionally opens only `http:`/`https:`.
- A tab may leave the state only through an explicit user close. Absence from a snapshot never deletes it.
- Commands below are run from `D:\DangKhoa\project\startPageWeb`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

Each is pinned by a test in the named task.

1. Chrome reports no tabs or only some (shutdown, slow session restore): every tile survives as a sleeping tile (Task 4).
2. Several tabs with the same URL in different groups across a restart: each is matched once, in order, with none duplicated (Task 4).
3. A corrupt or hostile backup/bookmark file (bad JSON, `javascript:` links): it is refused or the bad links dropped, and current data is untouched (Tasks 1, 10).
4. A tab closes or moves while it is being dragged: the drop does nothing and nothing crashes (Tasks 2, 9).
5. 400 open tabs: the board renders in under 1 s and search responds in under 100 ms per keystroke (Tasks 8, 11).

## Decisions the spec leaves open

- **Window closed** (`isWindowClosing`): its tabs become sleeping tiles rather than disappearing, because Chrome exit cannot be told apart from closing one window.
- **Order sync** covers order inside a group only. Order of panels on the board and order inside Ungrouped stay in the app.
- **Restoring** an Inactive group or workspace offers "Restore" (sleeping tiles, no RAM) and "Restore and open". Clicking a single tile opens it.
- **Sync conflict** (both sides changed since the last sync): Chrome wins. Turning sync back on: the app wins, except that Ungrouped tabs sitting in a Chrome group are adopted.
- **Pinned tabs** are never put into Chrome groups, because grouping unpins them.
- **Manual** sleep and Inactive ignore exemptions, except that the active tab of a window cannot be slept.

- **Frequent shortcut** is the F key outside text fields, because Alt+F opens Chrome's menu.

## Test notation

A test shown as a title without a body must assert exactly what its title says; where the title gives values, use those values. `test.e2e` marks a Playwright test that belongs in the task's `tests/e2e` file.

## File Structure

```
package.json  tsconfig.json  vite.config.ts  vite.worker.config.ts  playwright.config.ts
index.html                 web build and extension app page
newtab.html                extension New Tab page (same app, mode=newtab)
public/manifest.json       extension manifest; public/icons/{16,32,48,128}.png
scripts/package.mjs        zips dist/extension
src/core/types.ts          all state types, Command, Effect
src/core/schema.ts         zod schema, parseBackup, isAllowedUrl
src/core/defaults.ts       createInitialState, DEFAULT_SETTINGS
src/core/apply.ts          dispatcher
src/core/commands/*.ts     workspaces, groups, board, tabs, lifecycle, widgets, settings
src/core/ingest.ts         Chrome snapshot into state, restart matching
src/core/groupSync.ts      three-way merge with Chrome tab groups
src/core/autopilot.ts      sleep and Inactive candidates
src/core/search.ts         palette ranking, URL-or-search resolution
src/core/bookmarks.ts      bookmark HTML parser
src/extension/background.ts  listeners, alarms
src/extension/engine.ts      serial queue, persistence, effects, reconcile
src/extension/chromeApi.ts   thin typed wrapper, faked in tests
src/extension/dirtyTracker.ts content script
src/host/{Host,ExtensionHost,WebHost,wallpaperStore}.ts
src/ui/                    App, TopBar, Board, GroupPanel, TabTile, Frequent,
                           widgets/, InactiveDrawer, Palette, Settings, dialogs, dnd/, theme.css
tests/unit/  tests/ui/  tests/e2e/
```

---

### Task 1: Scaffold, state model and validation

**Files:** Create the root config files, `index.html`, `.gitignore`, `src/core/{types,schema,defaults}.ts`. Test: `tests/unit/schema.test.ts`.

**Interfaces:** Produces the types below, plus:
- `createInitialState(ctx: Ctx): AppState` – workspace "Main", its Ungrouped group, 4 columns.
- `isAllowedUrl(url: string): boolean`
- `parseBackup(json: string): { ok: true; backup: Backup } | { ok: false; error: string }`
- `serializeBackup(state: AppState, wallpaper?: string): string`
- npm scripts: `dev`, `build:web`, `build:ext`, `test` (Vitest), `e2e`, `typecheck`, `package`.

```ts
export type Id = string;
export type GroupColor = 'grey'|'blue'|'red'|'yellow'|'green'|'pink'|'purple'|'cyan'|'orange';
export type TabStatus = 'open' | 'asleep' | 'ghost' | 'inactive'; // asleep = real discarded tab; ghost = no real tab
export interface Origin { groupId: Id; title: string; color: GroupColor; kind: Group['kind']; index: number }
export interface Tab {
  id: Id; groupId: Id; url: string; title: string; status: TabStatus;
  chromeTabId?: number; windowId?: number; active: boolean; pinned: boolean; audible: boolean;
  dirty: boolean; neverSleep: boolean; lastActiveAt: number; origin?: Origin; // origin only when inactive
}
export interface View { layout: 'list'|'grid'|'text'|'icon'; size: 'S'|'M'|'L' }
export interface Group {
  id: Id; workspaceId: Id; kind: 'normal'|'ungrouped'; title: string; color: GroupColor;
  tabIds: Id[]; collapsed: boolean; view: View; neverSleep: boolean;
}
export interface Link { id: Id; url: string; title: string }
interface WidgetBase { id: Id; workspaceId: Id; title: string; collapsed: boolean }
export type Widget =
  | WidgetBase & { kind: 'links'; links: Link[]; view: View }
  | WidgetBase & { kind: 'note'; text: string }
  | WidgetBase & { kind: 'todo'; items: { id: Id; text: string; done: boolean }[] };
export interface PanelRef { kind: 'group'|'links'|'note'|'todo'; id: Id }
export type BoardName = 'tabs' | 'frequent';
export type Board = PanelRef[][]; // length === settings.columns
export interface Workspace { id: Id; name: string; ungroupedId: Id; boards: Record<BoardName, Board>; inactiveTabIds: Id[] }
export interface Settings {
  sleepEnabled: boolean; sleepAfterMinutes: number; inactiveEnabled: boolean; inactiveAfterDays: number;
  neverSleepDomains: string[]; syncChromeGroups: boolean; pinAppTab: boolean; overrideNewTab: boolean;
  theme: 'system'|'light'|'dark'; accent: string; wallpaper: { kind: 'none' } | { kind: 'color'; color: string } | { kind: 'image' };
  columns: 2|3|4|5|6; clock: 'off'|'12h'|'24h';
}
export interface UndoEntry {
  id: Id; at: number; label: string; kind: 'tabs'|'group'|'workspace';
  tabs: { tab: Tab; index: number }[];
  groups: { group: Group; column: number; index: number }[];
  widgets: Widget[]; workspace?: { workspace: Workspace; index: number };
}
export interface AppState {
  version: 1; workspaces: Record<Id, Workspace>; workspaceOrder: Id[]; activeWorkspaceId: Id;
  groups: Record<Id, Group>; tabs: Record<Id, Tab>; widgets: Record<Id, Widget>;
  undo: UndoEntry[]; settings: Settings; // undo: newest first, max 50
}
export interface Backup { app: 'orchestab'; state: AppState; wallpaper?: string /* data URL */ }
export interface Ctx { now: number; newId: () => Id; sender?: { chromeTabId: number; windowId: number; mode: 'app'|'newtab' } }
export type Effect =
  | { type: 'activate'; tab: Tab } | { type: 'create'; tabId: Id; url: string; active: boolean; windowId?: number }
  | { type: 'navigate'; chromeTabId: number; tabId: Id; url: string }
  | { type: 'close'; tabs: Tab[] } | { type: 'closeChromeTab'; chromeTabId: number } | { type: 'discard'; tabs: Tab[] }
  | { type: 'notice'; message: string };
export type Result = { state: AppState; effects: Effect[] };
```

- [ ] **Step 1: Initialise** – `git init -b main`, `npm init -y`, then `npm i react react-dom @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities zod lucide-react @fontsource-variable/inter` and `npm i -D vite @vitejs/plugin-react typescript vitest jsdom @testing-library/react @testing-library/user-event @playwright/test @types/chrome @types/react @types/react-dom @types/node archiver`, then `npx playwright install chromium`. `tsconfig` strict with `noUncheckedIndexedAccess`.
- [ ] **Step 2: Write failing tests**

```ts
it('creates Main with 4 columns and spec defaults', () => {
  const s = createInitialState(ctx);
  expect(s.workspaces[s.activeWorkspaceId]!.name).toBe('Main');
  expect(s.settings).toMatchObject({ sleepEnabled: true, sleepAfterMinutes: 30, inactiveEnabled: true,
    inactiveAfterDays: 7, syncChromeGroups: true, pinAppTab: true, overrideNewTab: true, columns: 4 });
});
it('round-trips a backup', () => expect(parseBackup(serializeBackup(s))).toEqual({ ok: true, backup: { app: 'orchestab', state: s } }));
it.each(['', '{', '[]', '{"app":"other"}'])('refuses %s', j => expect(parseBackup(j).ok).toBe(false));
it('refuses dangling references', () => { /* group.tabIds contains 'missing' */ expect(parseBackup(json).ok).toBe(false); });
it('drops javascript: and data: links and tabs, keeps the rest', () => { /* 1 bad + 1 good link */ expect(links).toHaveLength(1); });
it.each([['javascript:alert(1)', false], ['data:text/html,x', false], ['https://a.b', true], ['chrome://settings', true], ['nope', false]])
  ('isAllowedUrl(%s)', (u, ok) => expect(isAllowedUrl(u)).toBe(ok));
```

- [ ] **Step 3:** Run `npm test` – expected FAIL (modules missing).
- [ ] **Step 4: Implement** the three modules. Import turns every `open`/`asleep` tab into `ghost` and strips `chromeTabId`, `windowId`, `active`, `audible`, `dirty`. Ungrouped is a panel on the `tabs` board like any group.
- [ ] **Step 5:** Run `npm test && npm run typecheck` – expected PASS.
- [ ] **Step 6: Commit** `feat: scaffold project and state model`.

---

### Task 2: Commands for workspaces, groups, board and moving tabs

**Files:** Create `src/core/apply.ts`, `src/core/commands/{workspaces,groups,board,tabs,widgets,settings}.ts`. Test: `tests/unit/commands.test.ts`, `tests/unit/invariants.ts`.

**Interfaces:** Produces `apply(state: AppState, command: Command, ctx: Ctx): Result` (never mutates its input) and, in `types.ts`:

```ts
export type Command =
  | { type: 'createWorkspace'; name: string } | { type: 'renameWorkspace'; id: Id; name: string }
  | { type: 'selectWorkspace'; id: Id } | { type: 'reorderWorkspaces'; order: Id[] }
  | { type: 'deleteWorkspace'; id: Id; mode: 'dissolve'|'close'; targetId?: Id }
  | { type: 'createGroup'; workspaceId: Id; title?: string; color?: GroupColor; tabIds?: Id[]; column?: number; index?: number }
  | { type: 'updateGroup'; id: Id; patch: Partial<Pick<Group,'title'|'color'|'view'|'collapsed'|'neverSleep'>> }
  | { type: 'moveGroupToWorkspace'; id: Id; workspaceId: Id } | { type: 'deleteGroup'; id: Id; mode: 'dissolve'|'close' }
  | { type: 'movePanel'; workspaceId: Id; panel: PanelRef; board: BoardName; column: number; index: number }
  | { type: 'setAllCollapsed'; workspaceId: Id; board: BoardName; collapsed: boolean }
  | { type: 'moveTabs'; tabIds: Id[]; groupId: Id; index: number } | { type: 'moveTabsToWorkspace'; tabIds: Id[]; workspaceId: Id }
  | { type: 'setNeverSleep'; tabIds: Id[]; value: boolean }
  | { type: 'openTab'; tabId: Id } | { type: 'openUrl'; url: string; groupId?: Id } | { type: 'closeTabs'; tabIds: Id[] }
  | { type: 'sleepTabs'; tabIds: Id[] } | { type: 'stashTabs'; tabIds: Id[] } | { type: 'stashGroup'; id: Id } | { type: 'stashWorkspace'; id: Id }
  | { type: 'restoreInactive'; tabIds: Id[]; open: boolean } | { type: 'deleteInactive'; tabIds: Id[] } | { type: 'undo'; entryId?: Id }
  | { type: 'createWidget'; workspaceId: Id; board: BoardName; kind: Widget['kind'] }
  | { type: 'updateWidget'; id: Id; patch: Record<string, unknown> } | { type: 'deleteWidget'; id: Id }
  | { type: 'addLinks'; widgetId: Id; links: { url: string; title: string }[]; index: number }
  | { type: 'pinTabs'; tabIds: Id[]; workspaceId: Id } // to the first links widget, creating "Links" if none
  | { type: 'moveLink'; linkId: Id; fromWidgetId: Id; toWidgetId: Id; index: number } | { type: 'deleteLink'; widgetId: Id; linkId: Id }
  | { type: 'importBookmarks'; workspaceId: Id; folders: { title: string; links: { url: string; title: string }[] }[] }
  | { type: 'updateSettings'; patch: Partial<Settings> } | { type: 'replaceState'; state: AppState };
```

This task covers everything except `openTab`…`undo`, `deleteGroup` and `deleteWorkspace` (Task 3).

- [ ] **Step 1: Write `checkInvariants(state)`** in `tests/unit/invariants.ts`: every non-inactive tab is in exactly one `group.tabIds` matching its `groupId`; every inactive tab is in exactly one `inactiveTabIds`; every group and widget is on exactly one board cell; each board has `settings.columns` columns; `workspaceOrder` matches `workspaces`. Call it after every `apply` in all core tests.
- [ ] **Step 2: Write failing tests**

```ts
it('moves several tabs keeping their given order', () => { /* [a,b,c] -> move [c,a] to g2 index 0 */ expect(g2.tabIds).toEqual(['c','a']); });
it('reorders inside the same group', () => { /* [a,b,c]: move a to index 2 */ expect(g.tabIds).toEqual(['b','a','c']); }); // index counted before removal
it('creates a group from dropped tabs', () => { expect(newGroup.tabIds).toEqual(['a','b']); expect(source.tabIds).toEqual([]); });
it('keeps an emptied group', () => expect(state.groups[g1]).toBeDefined());
it('ignores unknown or inactive tab ids in moveTabs', () => expect(apply(s, { type:'moveTabs', tabIds:['gone'], groupId:g1, index:0 }, ctx).state).toEqual(s));
it('ignores a move to a deleted group', () => expect(result.state).toEqual(s));
it('merges overflow columns into the last when columns shrink', () => { /* 4 -> 2 */ expect(board).toHaveLength(2); });
it('refuses moving a group panel or links widget to the wrong board', () => expect(result.state).toEqual(s));
it('moves a note between boards', () => expect(ws.boards.tabs.flat()).toContainEqual({ kind:'note', id }));
it('collapses every panel of one board');
it('addLinks drops disallowed URLs', () => expect(w.links).toHaveLength(1));
it('pinTabs uses the first links widget, or creates one titled "Links" on the frequent board');
it('updateWidget ignores a patch that fails the widget schema');
it('clamps sleepAfterMinutes to 1..1440 and inactiveAfterDays to 1..365');
it('trims names and refuses empty workspace names');
```

- [ ] **Step 3:** `npm test` – FAIL. **Step 4: Implement.** Unknown ids make a command a no-op returning the same state. New groups default to the next unused color, title `''` (shown as "Untitled"). `moveGroupToWorkspace` is refused for Ungrouped. `importBookmarks` creates one links widget per folder, appended to the shortest frequent column.
- [ ] **Step 5:** `npm test` – PASS. **Step 6: Commit** `feat: core commands`.

---

### Task 3: Opening, closing, sleeping, Inactive and undo

**Files:** Create `src/core/commands/lifecycle.ts`. Modify `apply.ts`, `commands/{groups,workspaces}.ts`. Test: `tests/unit/lifecycle.test.ts`.

**Interfaces:** Consumes Task 2. Produces the remaining commands.

- [ ] **Step 1: Write failing tests**

```ts
describe('openTab', () => {
  it('open/asleep -> activate');
  it('ghost -> create active in sender.windowId, status open');
  it('inactive -> back to its origin group at origin.index, recreating the group if gone, then create');
  it('newtab sender + live tab -> activate, then closeChromeTab(sender)');
  it('newtab sender + ghost -> navigate sender, tab takes sender.chromeTabId');
});
it('openUrl with a groupId appends to that group; without one uses Ungrouped of the active workspace');
it('openUrl from newtab sender navigates the sender');
it('closeTabs removes tiles, emits close, and pushes one undo entry for the batch');
it('undo of one tab restores group and index and emits create(active:false)');
it('undo of several tabs or a group/workspace restores ghosts and emits no create');
it('undo of dissolve moves back tabs that still exist without duplicating them');
it('undo into a group deleted since: goes to Ungrouped of the active workspace');
it('keeps at most 50 undo entries');
it('sleepTabs discards open tabs, skips active ones with a notice');
it('stashTabs emits close, records origin, and does not create an undo entry');
it('stashGroup removes the group panel; restoreInactive rebuilds it with same id, title and color');
it('stashWorkspace stashes every tab and keeps the workspace');
it('restoreInactive open:false -> ghosts, no effects; open:true -> one create per tab, only the first active');
it('deleteGroup dissolve -> tabs to Ungrouped, close -> closeTabs; Ungrouped is refused');
it('deleteWorkspace dissolve -> target Ungrouped, inactive entries move too; last workspace is refused');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** Web-safe: `activate`, `close` and `discard` carry the full `Tab` because the state may no longer hold it. Stashing a ghost emits no `close`. Waking sets `lastActiveAt = ctx.now`.
- [ ] **Step 4:** `npm test` – PASS. **Step 5: Commit** `feat: tab lifecycle and undo`.

---

### Task 4: Ingesting Chrome and surviving restarts

**Files:** Create `src/core/ingest.ts`. Test: `tests/unit/ingest.test.ts`.

**Interfaces:** Produces:

```ts
export interface SnapTab { chromeTabId: number; windowId: number; index: number; url: string; title: string; active: boolean;
  pinned: boolean; audible: boolean; discarded: boolean; chromeGroupId: number /* -1 none */; openerTabId?: number }
export interface SnapGroup { chromeGroupId: number; windowId: number; title: string; color: GroupColor; collapsed: boolean }
export interface Snapshot { tabs: SnapTab[]; groups: SnapGroup[] }
export interface IngestInfo { closedByUser: number[]; replaced: [oldId: number, newId: number][]; startup: boolean }
export function ingest(state: AppState, snap: Snapshot, info: IngestInfo, ctx: Ctx): Result;
export function isHiddenUrl(url: string, extensionOrigin: string): boolean; // app pages, chrome://newtab, chrome://new-tab-page, ''
```

Hidden tabs are filtered by the caller. Matching order: (1) `replaced`, (2) `chromeTabId` outside startup, (3) `chromeTabId` **and** URL during startup, (4) during startup, unmatched by URL in snapshot order against state order, preferring a tab whose group title equals the snapshot group's title. Unmatched snapshot tabs are new. Unmatched state tabs become `ghost` unless listed in `closedByUser`, which removes them with an undo entry.

- [ ] **Step 1: Write failing tests**

```ts
it('imports first-run tabs into Ungrouped of the active workspace');
it('updates url, title, audible, pinned; keeps the last non-empty title');
it('maps discarded to asleep');
it('puts a new tab into its opener\'s group, otherwise Ungrouped');
it('a user-closed tab disappears and is undoable');
it('empty snapshot turns every live tab into a ghost and removes none');          // Review Focus 1
it('partial snapshot then full snapshot during startup reconnects all ghosts');    // Review Focus 1
it('three tabs with one URL in two groups reconnect once each, no duplicates');    // Review Focus 2
it('a reused chromeTabId with a different URL is not matched at startup');
it('outside startup a new tab with a ghost\'s URL does not take over the ghost');
it('onReplaced keeps the tile');
it('lastActiveAt is set when a tab becomes active and again when it stops being active');
it('startup emits discard for every restored non-active tab that is not discarded');
it('is idempotent: ingesting the same snapshot twice returns an equal state and no effects');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** A navigation (URL change) clears `dirty`.
- [ ] **Step 4:** PASS. **Step 5: Commit** `feat: ingest Chrome snapshots`.

---

### Task 5: Two-way Chrome group sync

**Files:** Create `src/core/groupSync.ts`. Test: `tests/unit/groupSync.test.ts`.

**Interfaces:** Consumes `Snapshot`. Produces:

```ts
export interface SyncMemory { // session-scoped, not part of AppState
  bindings: Record<number, { groupId: Id; windowId: number; title: string; color: GroupColor }>; // by chromeGroupId
  membership: Record<number, number>;  // chromeTabId -> chromeGroupId or -1 at last sync
  order: Record<number, number[]>;     // chromeGroupId -> chromeTabIds at last sync
}
export type SyncOp =
  | { type: 'group'; chromeTabIds: number[]; windowId: number; groupId: Id; chromeGroupId?: number }
  | { type: 'ungroup'; chromeTabIds: number[] }
  | { type: 'update'; chromeGroupId: number; title?: string; color?: GroupColor; collapsed?: boolean }
  | { type: 'order'; chromeGroupId: number; chromeTabIds: number[] };
export function mergeGroups(state: AppState, snap: Snapshot, mem: SyncMemory, ctx: Ctx, opts?: { appWins?: boolean; workspaceChanged?: boolean }):
  { state: AppState; ops: SyncOp[]; mem: SyncMemory };
export const emptyMemory: SyncMemory;
```

Rule for each field (name, color, membership, in-group order), comparing both sides to `mem`: Chrome changed → app adopts; otherwise app differs → emit op. `mem` in the result is the state expected once the ops have run; the engine records the real id of any newly created Chrome group.

- [ ] **Step 1: Write failing tests**

```ts
it('adopts a new Chrome group into the active workspace with name and color');
it('binds an unbound Chrome group to the app group with same title and color that has no binding in that window');
it('two windows, one app group -> two bindings, no op moves a tab between windows');
it('renaming in Chrome renames the app group and the other window\'s copy');
it('renaming in the app emits update for every binding');
it('moving a tab in Chrome moves the tile; moving the tile emits group/ungroup');
it('both changed: Chrome wins');
it('moving to Ungrouped emits ungroup');
it('never emits group for pinned tabs');
it('ghosts and inactive tabs produce no ops');
it('in-group order: Chrome change adopted, app change emits order; ghosts keep their slot');
it('workspaceChanged collapses other workspaces\' groups and expands the current ones, skipping a group holding a window\'s active tab');
it('appWins: app membership pushed, but Ungrouped tabs in a Chrome group are adopted');
it('settles: applying the ops to a fake Chrome and merging again yields no ops and an equal state');
it('an emptied app group stays when Chrome drops its group');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** The settle test uses `applyOps(snap, ops): Snapshot` in `tests/unit/fakeChrome.ts`; run it over 200 random seeded edit sequences.
- [ ] **Step 4:** PASS. **Step 5: Commit** `feat: Chrome group sync`.

---

### Task 6: Autopilot for sleep and Inactive

**Files:** Create `src/core/autopilot.ts`. Test: `tests/unit/autopilot.test.ts`.

**Interfaces:** Produces `planAutopilot(state: AppState, now: number): { sleepIds: Id[]; inactiveIds: Id[] }` and `isExempt(state: AppState, tab: Tab): boolean`.

- [ ] **Step 1: Write failing tests**

```ts
it.each([[29 * MIN, false], [30 * MIN, true]])('idle %i sleeps: %s');
it('only open, non-active tabs sleep');
it.each(['audible','pinned','dirty','tab.neverSleep','group.neverSleep','domain'])('%s is exempt from sleep and from Inactive');
it('domain "github.com" covers gist.github.com but not notgithub.com');
it('open, asleep and ghost tabs go Inactive after 7 days');
it('each automation can be disabled on its own');
it('a lastActiveAt in the future yields nothing');
it('a tab due for both is listed only in inactiveIds');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** **Step 4:** PASS. **Step 5: Commit** `feat: autopilot`.

---

### Task 7: Extension engine

**Files:** Create `public/manifest.json`, `public/icons/*`, `vite.worker.config.ts`, `src/extension/{background,engine,chromeApi,dirtyTracker}.ts`, `src/host/{Host,ExtensionHost}.ts`, `newtab.html`, a minimal `src/ui/main.tsx` that lists tabs. Test: `tests/unit/engine.test.ts`, `tests/unit/dirtyTracker.test.ts`, `tests/e2e/{fixtures,engine.spec}.ts`.

**Interfaces:** Consumes Tasks 1–6. Produces:

```ts
export interface Host {
  capabilities: { sleep: boolean; liveTabs: boolean; chromeGroups: boolean; newTabOverride: boolean };
  getState(): AppState; subscribe(listener: () => void): () => void; ready: Promise<void>;
  dispatch(command: Command): Promise<{ notices: string[] }>;
  faviconUrl(url: string, size: number): string; currentWindowId?: number; mode: 'app'|'newtab';
}
export class Engine { constructor(api: ChromeApi, storage: Storage); dispatch(c: Command, sender?: Ctx['sender']): Promise<{ notices: string[] }>;
  reconcile(info?: Partial<IngestInfo>): Promise<void>; tick(): Promise<void>; }
```

Behaviour the engine must have:
- One promise queue; each job loads state from `chrome.storage.local['state']`, runs, saves, executes effects, then runs `mergeGroups` (if sync is on) and its ops inside the same job, so listeners fired by our own calls see bound ids.
- `SyncMemory` and a `started` flag live in `chrome.storage.session`. A missing flag means startup; startup matching lasts 60 s from then.
- Every tab/group/window event schedules `reconcile` debounced 100 ms. `onRemoved` adds to `closedByUser` only when `isWindowClosing` is false. Only `type: 'normal'` windows count.
- Corrupt stored state: copy to `state.corrupt.<timestamp>`, start fresh, notice the UI. Never overwrite without that copy.
- A failed Chrome call (tab already gone, discard refused) becomes a notice and a reconcile, never a rejected job.
- `chrome.alarms` every 1 minute calls `tick()` → `planAutopilot` → `sleepTabs`/`stashTabs`.
- App tab: `app.html` is emitted from `index.html`. With `pinAppTab`, each normal window gets one pinned at index 0 on startup and when the window is created; if the user closes it, it is not recreated in that window.
- `open-app` command (suggested `Alt+Q`) and action click: focus the app tab of the current window, else create one.
- `newtab.html`: if `overrideNewTab` is false, `chrome.tabs.update` itself to `chrome://new-tab-page`.
- `dirtyTracker`: on first `input` event in an editable element (not `type=search`, not `password`) sends `{ type: 'dirty', value: true }`; on `submit` sends `false`. Injected into already-open pages at install through `chrome.scripting`. Sends no content.

- [ ] **Step 1: Write failing unit tests** with a fake `ChromeApi`:

```ts
it('serialises concurrent dispatches without losing either');
it('does not duplicate a tab when onCreated fires before create resolves');
it('keeps a copy of corrupt state before starting fresh');
it('turns a rejected discard into a notice');
it('recreates nothing after the pinned app tab is closed by the user');
it('dirtyTracker message contains exactly type and value');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.**
- [ ] **Step 4: Write E2E** (`chromium.launchPersistentContext` with `--load-extension=dist/extension`, channel `chromium`; pages served by a local static server):

```ts
test('open pages appear, renaming a title updates the tile');
test('clicking a tile activates that tab and focuses its window');
test('grouping in Chrome shows on the page and back'); // through serviceWorker.evaluate
test('sleepTabs makes chrome.tabs.get(id).discarded true and the tile asleep');
test('closing the browser context and relaunching the same profile keeps every tile as sleeping');
test('Ctrl+T page: clicking a tile closes the temporary tab');
```

- [ ] **Step 5:** `npm test && npm run build:ext && npm run e2e` – PASS. **Step 6: Commit** `feat: extension engine`.

---

### Task 8: Interface shell, workspaces, groups and tiles

**Files:** Create `src/ui/{App,TopBar,Board,GroupPanel,TabTile,Favicon,ViewMenu,ContextMenu,Toasts,useHost}.tsx`, `src/ui/theme.css`. Test: `tests/ui/board.test.tsx`, `tests/ui/fakeHost.ts`.

**Interfaces:** Consumes `Host`. Produces `useAppState(): AppState`, `useDispatch(): (c: Command) => void` (shows notices as toasts), `<Board board: BoardName workspaceId: Id />`, `<PanelFrame panel: PanelRef title actions collapsed onToggle>` used by groups and widgets, `fakeHost(state): Host & { sent: Command[] }`.

Design tokens (`theme.css`, dark / light): bg `#0b0c0f`/`#f7f7f8`, panel `#131519`/`#ffffff`, raised `#1a1d23`/`#f1f1f3`, border `rgba(255,255,255,.08)`/`rgba(0,0,0,.08)`, text `#eceef2`/`#17181c`, muted `#8b909c`/`#6a6f7a`, default accent `#7c8cff`. Radius 10 panel, 7 tile. Inter Variable 13/18, panel titles 12 at weight 600. Spacing 4-based. Motion 140 ms `cubic-bezier(.2,.8,.2,1)`, none under `prefers-reduced-motion`. Contrast at least 4.5:1 for text.

- [ ] **Step 1: Write failing tests**

```ts
it('switching workspace dispatches selectWorkspace and closes nothing');
it.each(['list','grid','text','icon'])('renders layout %s; text has no favicon, icon has title as accessible name');
it('shows "Untitled" for an empty group title and the hostname for an empty tab title');
it('falls back to a letter avatar when the favicon fails');
it('marks sleeping, audible, exempt and other-window tiles with a labelled icon');
it('middle click closes; Enter opens; Delete closes the focused tile');
it('+ in a group: "example.com" dispatches openUrl https://example.com with groupId; "cats" opens a Google search');
it('collapse-all button dispatches setAllCollapsed and toggles to expand-all');
it('renames and recolors a group in place');
it('narrow viewport: shows min(columns, floor(width / 260)) columns, column i folding into i % n');
it('renders 400 tabs in under 1000 ms');   // Review Focus 5
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** Memoise tiles by tab object. URL-or-search uses `resolveInput(text): string` in `src/core/search.ts` (created here, extended in Task 11). TopBar: workspace tabs, search button, Frequent toggle, collapse all, clock, settings. Context menus: tile (open, close, sleep, move to Inactive, exempt, pin to Frequent, move to…), group (rename, color, view, exempt, sleep all, move to Inactive, move to workspace, delete).
- [ ] **Step 4:** PASS; load the extension and check both themes by screenshot. **Step 5: Commit** `feat: interface shell`.

---

### Task 9: Drag and drop, multi-select

**Files:** Create `src/ui/dnd/{DndProvider,dropCommand,useSelection,Marquee}.tsx`. Modify Board, GroupPanel, TabTile, TopBar. Test: `tests/unit/dropCommand.test.ts`, `tests/ui/selection.test.tsx`, `tests/e2e/dnd.spec.ts`.

**Interfaces:** Produces:

```ts
export type DragItem = { kind: 'tabs'; ids: Id[] } | { kind: 'panel'; panel: PanelRef } | { kind: 'link'; widgetId: Id; linkId: Id };
export type DropTarget = { kind: 'group'; groupId: Id; index: number } | { kind: 'cell'; board: BoardName; column: number; index: number }
  | { kind: 'workspace'; id: Id } | { kind: 'links'; widgetId: Id; index: number } | { kind: 'frequent' } | { kind: 'inactive' };
export function dropCommand(state: AppState, item: DragItem, target: DropTarget): Command | null;
export function useSelection(): { ids: Set<Id>; click(id: Id, e: { ctrlKey: boolean; shiftKey: boolean }): boolean; clear(): void };
```

- [ ] **Step 1: Write failing tests**

```ts
it('tabs on group -> moveTabs; on tab-board cell -> createGroup at that cell; on workspace -> moveTabsToWorkspace');
it('tabs on links -> addLinks and the tabs stay; on inactive -> stashTabs');
it('tabs on frequent -> pinTabs and the tabs stay');
it('group panel on workspace -> moveGroupToWorkspace; panel on cell -> movePanel');
it('returns null when every dragged tab no longer exists, and drops only the missing ones otherwise');  // Review Focus 4
it('dragging an unselected tile drags only it; dragging a selected one drags the whole selection in visual order');
it('Ctrl toggles, Shift selects a range in visual order, Escape and empty click clear');
it('Ctrl+click selects and does not open the tab');
test.e2e('mouse: move a tile between groups, to empty space, and to a workspace tab; keyboard: move a tile with Space and arrows');
test.e2e('closing the real tab mid-drag leaves the page working');   // Review Focus 4
```

- [ ] **Step 2:** FAIL. **Step 3: Implement** with dnd-kit pointer (6 px activation distance) and keyboard sensors, drag overlay with a count badge, and optimistic order until the next state arrives. Hovering a workspace tab for 500 ms while dragging selects it.
- [ ] **Step 4:** PASS. **Step 5: Commit** `feat: drag and drop`.

---

### Task 10: Frequent and widgets

**Files:** Create `src/core/bookmarks.ts`, `src/ui/Frequent.tsx`, `src/ui/widgets/{LinksWidget,NoteWidget,TodoWidget,AddWidget}.tsx`. Test: `tests/unit/bookmarks.test.ts`, `tests/ui/frequent.test.tsx`.

**Interfaces:** Produces `parseBookmarks(html: string, parse: (html: string) => Document): { title: string; links: { url: string; title: string }[] }[]`.

- [ ] **Step 1: Write failing tests**

```ts
it('parses nested folders into "Parent / Child" groups, loose links into "Bookmarks", skipping empty folders');
it('drops javascript: bookmarks and returns [] for a non-bookmark file');   // Review Focus 3
it('Frequent is closed on mount even after it was open before unmount');
it('toggle button and the F key (outside text fields) open it; its region has no overflow scrolling and sits before the tab board in the DOM');
it('clicking a link dispatches openUrl every time, never openTab');
it('shows each workspace its own widgets');
it('note saves 400 ms after typing and on blur; a remote update does not overwrite a focused note');
it('todo adds with Enter, toggles, deletes and keeps order');
it('links, notes and todos collapse and change view');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** Slide-down animates with `grid-template-rows: 0fr → 1fr`. Links widgets are offered only in Frequent; note and to-do in both boards. Notes are plain text.
- [ ] **Step 4:** PASS. **Step 5: Commit** `feat: Frequent and widgets`.

---

### Task 11: Inactive drawer, delete dialog, undo and palette

**Files:** Create `src/ui/{InactiveDrawer,DeleteDialog,RecentlyClosed,Palette}.tsx`. Modify `src/core/search.ts`, `App.tsx`. Test: `tests/unit/search.test.ts`, `tests/ui/{inactive,palette}.test.tsx`.

**Interfaces:** Produces `search(state: AppState, query: string, limit?: number): SearchResult[]` with `SearchResult = { kind: 'tab'|'inactive'|'link'|'command'|'web'; id: string; title: string; subtitle: string; command: Command | { type: 'ui'; action: 'settings'|'frequent'|'newGroup'|'newWorkspace'|'collapseAll' } }`.

- [ ] **Step 1: Write failing tests**

```ts
it('matches title, hostname and path, ignoring case and Vietnamese diacritics ("duong" finds "Đường")');
it('orders prefix > word start > substring, and open tab > asleep/ghost > link > inactive > command');
it('always ends with one web result; "example.com" opens the address, "cats" searches Google');
it('searches every workspace');
it('searches 2000 items in under 100 ms');   // Review Focus 5
it('Ctrl+K opens, arrows move, Enter runs, Escape closes and returns focus');
it('drawer is collapsed by default, shows the count, groups entries by origin, and offers Restore, Restore and open, Delete');
it('delete dialog offers Dissolve and Close; an empty group is deleted without a dialog');
it('deleteInactive asks for confirmation');
it('closing shows an Undo toast for 8 s; Ctrl+Z outside text fields undoes the latest; Recently closed lists 50');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** Deleting a workspace also asks for the target workspace when dissolving. Diacritics: NFD strip plus `đ→d`.
- [ ] **Step 4:** PASS. **Step 5: Commit** `feat: Inactive, undo and palette`.

---

### Task 12: Settings, theming and backup

**Files:** Create `src/ui/Settings.tsx`, `src/host/wallpaperStore.ts`, `src/ui/{Clock,useTheme}.tsx`. Test: `tests/ui/settings.test.tsx`, `tests/e2e/backup.spec.ts`.

**Interfaces:** Produces `wallpaperStore: { get(): Promise<Blob|null>; set(b: Blob): Promise<void>; clear(): Promise<void> }` (IndexedDB).

- [ ] **Step 1: Write failing tests**

```ts
it('changes both delays, and disables sleep and Inactive independently');
it('edits exempt domains, storing "https://www.GitHub.com/x" as "github.com"');
it('hides sleep, sync, pinned tab and New Tab settings when capabilities lack them');
it('system theme follows prefers-color-scheme changes live');
it('an accent with contrast under 4.5:1 gets black or white text, whichever is higher');
it('refuses a wallpaper over 20 MB or a non-image, keeping the current one');
it('importing shows the counts and asks before replacing; a bad file shows the error and changes nothing');
test.e2e('export, wipe, import: workspaces, groups, Frequent and wallpaper return; live tabs reconnect');
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** Turning `syncChromeGroups` on makes the engine call `mergeGroups` with empty memory and `appWins: true`. Wallpaper gets a dim overlay keeping text at 4.5:1. `replaceState` clears `SyncMemory` and runs one startup-mode ingest. Before replacing, the engine keeps the previous state in `state.beforeImport`.
- [ ] **Step 4:** PASS. **Step 5: Commit** `feat: settings and backup`.

---

### Task 13: Web build

**Files:** Create `src/host/WebHost.ts`, `src/ui/InstallBanner.tsx`. Test: `tests/unit/webHost.test.ts`, `tests/e2e/web.spec.ts`.

**Interfaces:** Produces `class WebHost implements Host` with `capabilities` all false, `mode: 'app'`.

Switching algorithm for `activate` and `create`: `w = window.open('', 'orchestab_' + tab.id)`; if `w` is null, notice "Allow pop-ups for this site"; if reading `w.location.href` throws, the tab exists, so `w.focus()`; if it reads `about:blank`, set `w.location.href = tab.url`.

- [ ] **Step 1: Write failing tests**

```ts
it('navigates a blank window, focuses a cross-origin one without navigating it');
it('refuses non-http(s) URLs and reports a blocked pop-up');
it('persists to localStorage and follows the storage event from another page');
it('a full localStorage shows a notice and keeps the in-memory state');
test.e2e('a normal site is refocused, not reopened; a site sending COOP same-origin-allow-popups opens again'); // two local servers on different origins
```

- [ ] **Step 2:** FAIL. **Step 3: Implement.** Close is best effort. Sleep UI hidden; manual Inactive works and autopilot does not run.
- [ ] **Step 4: Check opener safety.** In the E2E, set `w.opener = null` before navigating. If refocusing still passes, keep it; if not, remove it and record in README that opened sites can navigate the Orchestab page.
- [ ] **Step 5:** PASS. **Step 6: Commit** `feat: web build`.

---

### Task 14: Packaging, docs and full verification

**Files:** Create `scripts/package.mjs`, `README.md`. Test: `tests/e2e/release.spec.ts`.

- [ ] **Step 1: Write failing test** – `npm run package` produces `release/orchestab-extension-<version>.zip` with `manifest.json` at its root, and the unzipped folder loads in Chromium with no extension errors.
- [ ] **Step 2:** FAIL. **Step 3: Implement.** README covers: install (unzip to a permanent folder → `chrome://extensions` → Developer mode → Load unpacked), updating without losing data (replace files in the same folder, press Reload), moving data between builds, permissions and why, known limits from spec §6.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run build:web && npm run build:ext && npm run e2e && npm run package` – all PASS.
- [ ] **Step 5: Manual check in real Chrome**, recording results in README "Verified": Alt+Q; toolbar icon; Ctrl+T with typing in the address bar; New Tab override off; pinned app tab per window; a full Chrome exit and restart with "Continue where you left off" on and off; group sync with two windows; YouTube playing is not slept; unsaved text is not slept; web build against YouTube and GitHub.
- [ ] **Step 6: Commit** `chore: package and document Orchestab`.
