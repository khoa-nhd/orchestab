export type Id = string;
export type GroupColor = 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange';
export type TabStatus = 'open' | 'asleep' | 'ghost' | 'inactive'; // asleep = real discarded tab; ghost = no real tab
export interface Origin {
  groupId: Id; title: string; color: GroupColor; kind: Group['kind']; index: number;
  neverSleep?: boolean; view?: View; // of the group; missing in entries made before they were kept
}
export interface Tab {
  id: Id; groupId: Id; url: string; title: string; status: TabStatus;
  chromeTabId?: number; windowId?: number; active: boolean; pinned: boolean; audible: boolean;
  dirty: boolean; neverSleep: boolean; lastActiveAt: number; origin?: Origin; // origin only when inactive
}
export interface View { layout: 'list' | 'grid' | 'text' | 'icon'; size: 'S' | 'M' | 'L' }
export interface Group {
  id: Id; workspaceId: Id; kind: 'normal' | 'ungrouped'; title: string; color: GroupColor;
  tabIds: Id[]; collapsed: boolean; view: View; neverSleep: boolean;
}
export interface Link { id: Id; url: string; title: string }
interface WidgetBase { id: Id; workspaceId: Id; title: string; collapsed: boolean }
export type Widget =
  | WidgetBase & { kind: 'links'; links: Link[]; view: View }
  | WidgetBase & { kind: 'note'; text: string }
  | WidgetBase & { kind: 'todo'; items: { id: Id; text: string; done: boolean }[] };
export interface PanelRef { kind: 'group' | 'links' | 'note' | 'todo'; id: Id }
export type BoardName = 'tabs' | 'frequent';
export type Board = PanelRef[][]; // length === settings.columns
export interface Workspace { id: Id; name: string; ungroupedId: Id; boards: Record<BoardName, Board>; inactiveTabIds: Id[] }
export interface Settings {
  sleepEnabled: boolean; sleepAfterMinutes: number; inactiveEnabled: boolean; inactiveAfterDays: number;
  neverSleepDomains: string[]; syncChromeGroups: boolean; pinAppTab: boolean; overrideNewTab: boolean;
  theme: 'system' | 'light' | 'dark'; accent: string; wallpaper: { kind: 'none' } | { kind: 'color'; color: string } | { kind: 'image' };
  columns: 2 | 3 | 4 | 5 | 6; clock: 'off' | '12h' | '24h';
  googleSuggestions: boolean; wallpaperDim: number; panelOpacity: number; // dim: 0-90 %, opacity: 40-100 %
}
export interface UndoEntry {
  id: Id; at: number; label: string; kind: 'tabs' | 'group' | 'workspace';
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
export interface Ctx { now: number; newId: () => Id; sender?: { chromeTabId: number; windowId: number; mode: 'app' | 'newtab' } }
export type Effect =
  | { type: 'activate'; tab: Tab } | { type: 'create'; tabId: Id; url: string; active: boolean; windowId?: number }
  | { type: 'navigate'; chromeTabId: number; tabId: Id; url: string }
  | { type: 'close'; tabs: Tab[] } | { type: 'closeChromeTab'; chromeTabId: number } | { type: 'discard'; tabs: Tab[] }
  | { type: 'notice'; message: string };
/** What a command came to. `refused`: it was not taken in, or not stored. Notices may be about something else. */
export interface Answer { notices: string[]; refused?: true }
export type Result = { state: AppState; effects: Effect[] };
export type Command =
  | { type: 'createWorkspace'; name: string } | { type: 'renameWorkspace'; id: Id; name: string }
  | { type: 'selectWorkspace'; id: Id } | { type: 'reorderWorkspaces'; order: Id[] }
  | { type: 'deleteWorkspace'; id: Id; mode: 'dissolve' | 'close'; targetId?: Id }
  | { type: 'createGroup'; workspaceId: Id; title?: string; color?: GroupColor; tabIds?: Id[]; column?: number; index?: number }
  | { type: 'updateGroup'; id: Id; patch: Partial<Pick<Group, 'title' | 'color' | 'view' | 'collapsed' | 'neverSleep'>> }
  | { type: 'moveGroupToWorkspace'; id: Id; workspaceId: Id } | { type: 'deleteGroup'; id: Id; mode: 'dissolve' | 'close' }
  | { type: 'movePanel'; workspaceId: Id; panel: PanelRef; board: BoardName; column: number; index: number }
  | { type: 'setAllCollapsed'; workspaceId: Id; board: BoardName; collapsed: boolean }
  | { type: 'moveTabs'; tabIds: Id[]; groupId: Id; index: number } | { type: 'moveTabsToWorkspace'; tabIds: Id[]; workspaceId: Id }
  | { type: 'setNeverSleep'; tabIds: Id[]; value: boolean }
  | { type: 'openTab'; tabId: Id } | { type: 'openUrl'; url: string; groupId?: Id } | { type: 'closeTabs'; tabIds: Id[] }
  | { type: 'sleepTabs'; tabIds: Id[] } | { type: 'stashTabs'; tabIds: Id[] } | { type: 'stashGroup'; id: Id } | { type: 'stashWorkspace'; id: Id }
  // To where they were; or into a group, at `index` or the end; or into a new group in a cell of the tab board.
  | { type: 'restoreInactive'; tabIds: Id[]; open: boolean; groupId?: Id; workspaceId?: Id; column?: number; index?: number }
  | { type: 'deleteInactive'; tabIds: Id[] } | { type: 'undo'; entryId?: Id }
  | { type: 'createWidget'; workspaceId: Id; board: BoardName; kind: Widget['kind'] }
  | { type: 'updateWidget'; id: Id; patch: Record<string, unknown> } | { type: 'deleteWidget'; id: Id }
  | { type: 'addLinks'; widgetId: Id; links: { url: string; title: string }[]; index: number }
  | { type: 'pinTabs'; tabIds: Id[]; workspaceId: Id } // to the first links widget, creating "Links" if none
  | { type: 'moveLink'; linkId: Id; fromWidgetId: Id; toWidgetId: Id; index: number } | { type: 'deleteLink'; widgetId: Id; linkId: Id }
  | { type: 'importBookmarks'; workspaceId: Id; folders: { title: string; links: { url: string; title: string }[] }[] }
  | { type: 'updateSettings'; patch: Partial<Settings> } | { type: 'replaceState'; state: AppState };
