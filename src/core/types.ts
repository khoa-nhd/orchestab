export type Id = string;
export type GroupColor = 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange';
export type TabStatus = 'open' | 'asleep' | 'ghost' | 'inactive'; // asleep = real discarded tab; ghost = no real tab
export interface Origin { groupId: Id; title: string; color: GroupColor; kind: Group['kind']; index: number }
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
export type Result = { state: AppState; effects: Effect[] };
