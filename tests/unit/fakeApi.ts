import type { ChromeApi, ChromeTab, StorageApi } from '../../src/extension/chromeApi';
import type { Engine } from '../../src/extension/engine';
import type { SnapTab } from '../../src/core/ingest';
import { FakeChrome } from './fakeChrome';

export const ORIGIN = 'chrome-extension://orchestab';
export const APP = `${ORIGIN}/app.html`;
export const NEWTAB = 'chrome://newtab/';

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const turn = () => new Promise<void>((r) => { setImmediate(r); });

/** Copies like chrome.storage does, and takes a turn of the event loop for every call. */
export class FakeArea {
  data: Record<string, unknown> = {};
  writes: Record<string, unknown>[] = [];
  refuse: (items: Record<string, unknown>) => boolean = () => false;

  async get(key: string | null): Promise<Record<string, unknown>> {
    const found = key === null ? this.data : key in this.data ? { [key]: this.data[key] } : {};
    const copy = json(found);
    await turn();
    return copy;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    const copy = json(items);
    await turn();
    if (this.refuse(copy)) throw new Error('QUOTA_BYTES quota exceeded');
    this.writes.push(copy);
    Object.assign(this.data, copy);
  }
}

export class FakeStorage implements StorageApi {
  local = new FakeArea();
  session = new FakeArea();
}

/** A worker that can be killed: from then on none of its storage or Chrome calls happens or answers. */
export function mortal(api: FakeApi, storage: FakeStorage, writesLeft: number, when: 'after the write' | 'before the next write') {
  let left = writesLeft;
  let dead = false;
  const never = () => new Promise<never>(() => {});
  const area = (a: FakeArea) => ({
    get: (key: string | null) => (dead ? never() : a.get(key)),
    set: async (items: Record<string, unknown>) => {
      if (when === 'before the next write' && left === 0) dead = true;
      if (dead) return never();
      left--;
      await a.set(items);
      if (when === 'after the write' && left === 0) dead = true;
      if (dead) return never();
    },
  });
  const guarded = new Proxy(api, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? (...args: unknown[]) => (dead ? never() : value.apply(target, args)) : value;
    },
  });
  return { api: guarded, storage: { local: area(storage.local), session: area(storage.session) }, isDead: () => dead };
}

type Method = Exclude<keyof ChromeApi, 'origin'>;
type Hooks = Partial<Record<Method, (...args: any[]) => void | Promise<void>>>;

/** ChromeApi over FakeChrome: ids change on discard, and every change sends the event Chrome would send. */
export class FakeApi implements ChromeApi {
  origin = ORIGIN;
  engine?: Engine;
  chrome = new FakeChrome({ tabs: [], groups: [] });
  pending = new Map<number, string>(); // chromeTabId -> pendingUrl
  keptAwake = new Set<number>(); // tabs whose autoDiscardable is false; a replaced tab starts discardable again
  calls: string[] = [];
  tabQueries = 0;
  focused: number[] = [];
  /** Throws to make a call fail; may also do something first. */
  before: Hooks = {};
  after: Hooks = {};

  add(windowId: number, over: Partial<SnapTab> = {}): number {
    const id = this.chrome.create(windowId, over);
    if (over.active) this.chrome.activate(id);
    this.engine?.schedule();
    return id;
  }

  /** What the user does in Chrome. */
  userClose(id: number, isWindowClosing = false): void {
    this.chrome.close(id);
    this.engine?.onTabRemoved(id, isWindowClosing);
  }

  navigate(id: number, url: string): void {
    Object.assign(this.chrome.tab(id), { url, title: `At ${url}` });
    this.pending.delete(id);
    this.engine?.schedule();
  }

  /** Loads everything that is still pending. */
  settle(): void {
    for (const [id, url] of [...this.pending]) if (this.chrome.tabs.some((t) => t.chromeTabId === id)) this.navigate(id, url);
  }

  replace(id: number, over: Partial<SnapTab> = {}): number {
    const added = this.chrome.newTabId();
    Object.assign(this.chrome.tab(id), { chromeTabId: added, ...over });
    const pending = this.pending.get(id);
    if (pending !== undefined) this.pending.set(added, pending);
    this.pending.delete(id);
    this.engine?.onTabReplaced(added, id);
    return added;
  }

  private async call<T>(name: Method, args: unknown[], work: () => T): Promise<T> {
    this.calls.push(`${name} ${JSON.stringify(args).slice(1, -1)}`);
    await turn();
    await this.before[name]?.(...args);
    const result = work();
    this.engine?.schedule();
    await this.after[name]?.(...args);
    await turn();
    return result;
  }

  async tabs(): Promise<ChromeTab[]> {
    this.tabQueries++;
    await turn();
    await this.before.tabs?.();
    const tabs = this.chrome.snapshot().tabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index).map((t) => {
      const pendingUrl = this.pending.get(t.chromeTabId);
      return {
        id: t.chromeTabId, windowId: t.windowId, index: t.index, url: t.url, title: t.title, active: t.active, pinned: t.pinned,
        audible: t.audible, discarded: t.discarded, groupId: t.chromeGroupId, loading: pendingUrl !== undefined,
        autoDiscardable: !this.keptAwake.has(t.chromeTabId),
        ...(pendingUrl ? { pendingUrl } : {}), ...(t.openerTabId === undefined ? {} : { openerTabId: t.openerTabId }),
      };
    });
    await this.after.tabs?.();
    await turn();
    return tabs;
  }

  async groups() {
    await turn();
    return this.chrome.snapshot().groups;
  }

  async lastWindow() {
    await turn();
    return this.chrome.tabs[0]?.windowId;
  }

  createTab(o: { url: string; active: boolean; windowId: number; pinned?: boolean; index?: number }) {
    return this.call('createTab', [o], () => {
      const id = this.chrome.create(o.windowId, { url: '', title: '' });
      this.pending.set(id, o.url);
      if (o.pinned) this.chrome.setPinned(id, true);
      if (o.index !== undefined) this.chrome.drag(id, o.index);
      if (o.active) this.chrome.activate(id);
      return { id, windowId: o.windowId };
    });
  }

  createWindow(url: string) {
    return this.call('createWindow', [url], () => {
      const windowId = 900;
      return { id: this.chrome.create(windowId, { url, active: true }), windowId };
    });
  }

  updateTab(id: number, changes: { url?: string; active?: boolean; pinned?: boolean; autoDiscardable?: boolean }) {
    return this.call('updateTab', [id, changes], () => {
      const t = this.chrome.tab(id);
      if (changes.autoDiscardable === false) this.keptAwake.add(id);
      if (changes.autoDiscardable === true) this.keptAwake.delete(id);
      if (changes.url !== undefined) this.pending.set(id, changes.url);
      if (changes.pinned !== undefined) this.chrome.setPinned(id, changes.pinned);
      if (changes.active) this.chrome.activate(id);
      return { windowId: t.windowId };
    });
  }

  moveTab(id: number, index: number) {
    return this.call('moveTab', [id, index], () => this.chrome.drag(id, index));
  }

  closeTab(id: number) {
    return this.call('closeTab', [id], () => this.userClose(id));
  }

  discardTab(id: number) {
    return this.call('discardTab', [id], () => {
      if (this.chrome.tab(id).discarded) throw new Error(`Cannot discard tab with id: ${id}.`);
      return this.replace(id, { discarded: true });
    });
  }

  focusWindow(id: number) {
    return this.call('focusWindow', [id], () => { this.focused.push(id); });
  }

  groupTabs(ids: number[], to: { groupId: number } | { windowId: number }) {
    return this.call('groupTabs', [ids, to], () => ('groupId' in to
      ? this.chrome.group(ids, to.groupId, this.chrome.groupInfo(to.groupId).windowId)
      : this.chrome.group(ids, undefined, to.windowId)));
  }

  ungroupTabs(ids: number[]) {
    return this.call('ungroupTabs', [ids], () => this.chrome.ungroup(ids));
  }

  updateGroup(id: number, changes: object) {
    return this.call('updateGroup', [id, changes], () => { Object.assign(this.chrome.groupInfo(id), changes); });
  }
}
