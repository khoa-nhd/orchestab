import type { SnapGroup } from '../core/ingest';
import type { GroupColor } from '../core/types';

/** A tab of a normal window. */
export interface ChromeTab {
  id: number; windowId: number; index: number; url: string; pendingUrl?: string; title: string; active: boolean; pinned: boolean;
  audible: boolean; discarded: boolean; loading: boolean; groupId: number /* -1 none */; openerTabId?: number;
  autoDiscardable: boolean; // false: Chrome's Memory Saver leaves the tab alone
}

/** The part of Chrome the engine uses. Every call rejects when Chrome refuses it. */
export interface ChromeApi {
  origin: string; // chrome-extension://<id>
  tabs(): Promise<ChromeTab[]>; // of normal windows, in strip order
  groups(): Promise<SnapGroup[]>;
  lastWindow(): Promise<number | undefined>; // the normal window focused last
  createTab(o: { url: string; active: boolean; windowId: number; pinned?: boolean; index?: number }): Promise<{ id: number; windowId: number }>;
  createWindow(url: string): Promise<{ id: number; windowId: number }>;
  updateTab(id: number, changes: { url?: string; active?: boolean; pinned?: boolean; autoDiscardable?: boolean }): Promise<{ windowId: number }>;
  moveTab(id: number, index: number): Promise<void>;
  closeTab(id: number): Promise<void>;
  discardTab(id: number): Promise<number>; // the id of the discarded tab, usually a new one
  focusWindow(id: number): Promise<void>;
  groupTabs(ids: number[], to: { groupId: number } | { windowId: number }): Promise<number>;
  ungroupTabs(ids: number[]): Promise<void>;
  updateGroup(id: number, changes: { title?: string; color?: GroupColor; collapsed?: boolean }): Promise<void>;
}

/** chrome.storage, as far as the engine uses it. */
export interface StorageArea {
  get(key: string | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}
export interface StorageApi { local: StorageArea; session: StorageArea }

type Ids = [number, ...number[]];

function ids(list: number[]): Ids {
  if (list.length === 0) throw new Error('No tabs given');
  return list as Ids;
}

function realTab(t: chrome.tabs.Tab | undefined): { id: number; windowId: number } {
  if (t?.id === undefined || t.windowId === undefined) throw new Error('Chrome returned no tab');
  return { id: t.id, windowId: t.windowId };
}

export function createChromeApi(): ChromeApi {
  return {
    origin: chrome.runtime.getURL('').replace(/\/$/, ''),
    async tabs() {
      const tabs = await chrome.tabs.query({ windowType: 'normal' });
      return tabs.flatMap((t): ChromeTab[] => (t.id === undefined || t.id === chrome.tabs.TAB_ID_NONE ? [] : [{
        id: t.id, windowId: t.windowId, index: t.index, url: t.url ?? '', title: t.title ?? '', active: t.active, pinned: t.pinned,
        audible: t.audible ?? false, discarded: t.discarded, loading: t.status === 'loading', groupId: t.groupId,
        autoDiscardable: t.autoDiscardable,
        ...(t.pendingUrl === undefined ? {} : { pendingUrl: t.pendingUrl }),
        ...(t.openerTabId === undefined ? {} : { openerTabId: t.openerTabId }),
      }]));
    },
    async groups() {
      const groups = await chrome.tabGroups.query({});
      return groups.map((g) => ({
        chromeGroupId: g.id, windowId: g.windowId, title: g.title ?? '', color: g.color as GroupColor, collapsed: g.collapsed,
      }));
    },
    async lastWindow() {
      try {
        return (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id;
      } catch {
        return undefined; // there is no window
      }
    },
    async createTab(o) {
      return realTab(await chrome.tabs.create(o));
    },
    async createWindow(url) {
      return realTab((await chrome.windows.create({ url }))?.tabs?.[0]);
    },
    async updateTab(id, changes) {
      return realTab(await chrome.tabs.update(id, changes));
    },
    async moveTab(id, index) {
      await chrome.tabs.move(id, { index });
    },
    async closeTab(id) {
      await chrome.tabs.remove(id);
    },
    async discardTab(id) {
      return realTab(await chrome.tabs.discard(id)).id;
    },
    async focusWindow(id) {
      await chrome.windows.update(id, { focused: true });
    },
    async groupTabs(list, to) {
      return 'groupId' in to
        ? chrome.tabs.group({ tabIds: ids(list), groupId: to.groupId })
        : chrome.tabs.group({ tabIds: ids(list), createProperties: { windowId: to.windowId } });
    },
    async ungroupTabs(list) {
      await chrome.tabs.ungroup(ids(list));
    },
    async updateGroup(id, changes) {
      await chrome.tabGroups.update(id, changes);
    },
  };
}
