import { describe, expect, it } from 'vitest';
import { apply } from '../../src/core/apply';
import { createInitialState } from '../../src/core/defaults';
import type { AppState, Command } from '../../src/core/types';
import type { Host } from '../../src/host/Host';
import {
  BEFORE_IMPORT_KEY, DATA_LEFT_UNTOUCHED, NOT_FROM_WEB, POPUP_BLOCKED, STATE_KEY, STORAGE_FULL, WebHost, type OpenedWindow, type WebEnv,
} from '../../src/host/WebHost';

/** A window as the page sees it: blank, or at a page it may read only when it is of the same origin. */
class FakeWindow implements OpenedWindow {
  url = 'about:blank';
  crossOrigin = false;
  focused = 0;
  navigations: string[] = [];
  closed = false;
  opener: unknown = 'the Orchestab page';
  readonly location: { href: string };

  constructor() {
    const w = this; // eslint-disable-line @typescript-eslint/no-this-alias
    this.location = {
      get href(): string {
        if (w.crossOrigin) throw new DOMException('Blocked a frame from accessing a cross-origin frame', 'SecurityError');
        return w.url;
      },
      set href(url: string) {
        w.navigations.push(url);
        w.url = url;
        w.crossOrigin = true; // every site in these tests is of another origin
      },
    };
  }

  focus(): void { this.focused += 1; }
  close(): void { this.closed = true; }
}

class FakeStorage {
  readonly items = new Map<string, string>();
  /** Writes larger than this, in characters, fail as a full storage does. */
  quota = Infinity;
  getItem(key: string): string | null { return this.items.get(key) ?? null; }
  setItem(key: string, value: string): void {
    if (value.length > this.quota) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    this.items.set(key, value);
  }
  removeItem(key: string): void { this.items.delete(key); }
}

/** One browser: windows by name, one localStorage, and the pages that listen to it. */
class FakeBrowser {
  readonly windows = new Map<string, FakeWindow>();
  readonly storage = new FakeStorage();
  popupsBlocked = false;
  opened: string[] = []; // the names asked for
  private readonly pages = new Set<(key: string | null) => void>();

  env(): WebEnv & { onStorageListeners: () => number } {
    let mine: ((key: string | null) => void) | undefined;
    return {
      storage: {
        getItem: (k) => this.storage.getItem(k),
        setItem: (k, v) => {
          this.storage.setItem(k, v);
          for (const page of this.pages) if (page !== mine) page(k); // the event reaches the other pages only
        },
        removeItem: (k) => {
          this.storage.removeItem(k);
          for (const page of this.pages) if (page !== mine) page(k);
        },
      },
      open: (name) => {
        this.opened.push(name);
        if (this.popupsBlocked) return null;
        let w = this.windows.get(name);
        if (!w || w.closed) {
          w = new FakeWindow();
          this.windows.set(name, w);
        }
        return w;
      },
      onStorage: (listener) => {
        mine = listener;
        this.pages.add(listener);
        return () => { this.pages.delete(listener); };
      },
      onStorageListeners: () => this.pages.size,
    };
  }

  page(): WebHost {
    return new WebHost(this.env());
  }
}

const SITE = 'https://example.com/a';

async function openSite(host: WebHost, url = SITE) {
  const answer = await host.dispatch({ type: 'openUrl', url });
  const tab = Object.values(host.getState().tabs).find((t) => t.url === url)!;
  return { answer, tab };
}

function stored(b: FakeBrowser): AppState {
  return JSON.parse(b.storage.getItem(STATE_KEY)!) as AppState;
}

describe('WebHost', () => {
  it('is an app page that can do nothing to real tabs', () => {
    const host = new FakeBrowser().page();
    expect(host.mode).toBe('app');
    expect(host.capabilities).toEqual({ sleep: false, liveTabs: false, chromeGroups: false, newTabOverride: false });
    expect((host as Host).currentWindowId).toBeUndefined();
  });

  it('starts with an empty workspace Main', async () => {
    const host = new FakeBrowser().page();
    await host.ready;
    const state = host.getState();
    expect(state.workspaceOrder.map((id) => state.workspaces[id]!.name)).toEqual(['Main']);
    expect(Object.keys(state.tabs)).toEqual([]);
  });

  it('navigates a blank window, focuses a cross-origin one without navigating it', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const { answer, tab } = await openSite(host);
    expect(answer).toEqual({ notices: [] });
    expect(tab.status).toBe('open');
    expect(tab.chromeTabId).toBeUndefined();
    const w = b.windows.get(`orchestab_${tab.id}`)!;
    expect(w.navigations).toEqual([SITE]);

    await host.dispatch({ type: 'openTab', tabId: tab.id });
    expect(b.opened).toEqual([`orchestab_${tab.id}`, `orchestab_${tab.id}`]);
    expect(w.navigations).toEqual([SITE]); // not loaded again
    expect(w.focused).toBe(1);
    expect(b.windows.size).toBe(1);
  });

  it('opens the window before dispatch returns, inside the click that asked for it', () => {
    const b = new FakeBrowser();
    const host = b.page();
    void host.dispatch({ type: 'openUrl', url: SITE }); // not awaited: as a click handler calls it
    expect(b.opened).toHaveLength(1);
    expect([...b.windows.values()][0]!.navigations).toEqual([SITE]);
  });

  it('leaves the opener of the window it navigates: without it Chrome does not find the window by its name', async () => {
    const b = new FakeBrowser();
    const { tab } = await openSite(b.page());
    expect(b.windows.get(`orchestab_${tab.id}`)!.opener).toBe('the Orchestab page');
  });

  it('refuses non-http(s) URLs and reports a blocked pop-up', async () => {
    const b = new FakeBrowser();
    const state = createInitialState({ now: 0, newId: () => crypto.randomUUID() });
    const ungrouped = state.workspaces[state.activeWorkspaceId]!.ungroupedId;
    for (const [id, url] of [['file', 'file:///C:/secret.txt'], ['settings', 'chrome://settings/'], ['ftp', 'ftp://example.com/']]) {
      state.tabs[id!] = {
        id: id!, groupId: ungrouped, url: url!, title: id!, status: 'open', active: false, pinned: false, audible: false,
        dirty: false, neverSleep: false, lastActiveAt: 0,
      };
      state.groups[ungrouped]!.tabIds.push(id!);
    }
    b.storage.setItem(STATE_KEY, JSON.stringify(state));
    const host = b.page();

    for (const id of ['file', 'settings', 'ftp']) {
      expect((await host.dispatch({ type: 'openTab', tabId: id })).notices).toEqual([NOT_FROM_WEB]);
    }
    expect(b.opened).toEqual([]);

    b.popupsBlocked = true;
    const { answer } = await openSite(host);
    expect(answer.notices).toEqual([POPUP_BLOCKED]);
  });

  it('adds no tile for an address it could not open, however often it is asked', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const before = b.storage.getItem(STATE_KEY);
    b.popupsBlocked = true;
    for (let i = 0; i < 3; i++) {
      expect(await host.dispatch({ type: 'openUrl', url: SITE })).toEqual({ notices: [POPUP_BLOCKED], refused: true });
    }
    expect(await host.dispatch({ type: 'openUrl', url: 'chrome://settings/' })).toEqual({ notices: [NOT_FROM_WEB], refused: true });
    expect(host.getState().tabs).toEqual({});
    expect(b.storage.getItem(STATE_KEY)).toBe(before);
    b.popupsBlocked = false;
    await host.dispatch({ type: 'openUrl', url: SITE });
    expect(Object.values(host.getState().tabs).map((t) => [t.url, t.status])).toEqual([[SITE, 'open']]);
  });

  it('a sleeping tile it could not open stays sleeping, and an Inactive entry stays in Inactive', async () => {
    const b = new FakeBrowser();
    const state = createInitialState({ now: 0, newId: () => crypto.randomUUID() });
    const ws = state.workspaces[state.activeWorkspaceId]!;
    const tab = (id: string, status: 'ghost' | 'inactive') => ({
      id, groupId: ws.ungroupedId, url: `https://${id}.example.com/`, title: id, status, active: false, pinned: false, audible: false,
      dirty: false, neverSleep: false, lastActiveAt: 7,
    });
    state.tabs.g = tab('g', 'ghost');
    state.groups[ws.ungroupedId]!.tabIds.push('g');
    state.tabs.z = { ...tab('z', 'inactive'), origin: { groupId: ws.ungroupedId, title: 'Ungrouped', color: 'grey', kind: 'ungrouped', index: 0 } };
    ws.inactiveTabIds.push('z');
    b.storage.setItem(STATE_KEY, JSON.stringify(state));
    const host = b.page();
    b.popupsBlocked = true;
    for (const id of ['g', 'z']) {
      expect(await host.dispatch({ type: 'openTab', tabId: id })).toEqual({ notices: [POPUP_BLOCKED], refused: true });
    }
    expect(host.getState()).toEqual(state);
    expect(stored(b)).toEqual(state);
    // Restored and opened: back on the board, still sleeping.
    await host.dispatch({ type: 'restoreInactive', tabIds: ['z'], open: true });
    expect(host.getState().tabs.z!.status).toBe('ghost');
    expect(stored(b).tabs.z!.status).toBe('ghost');
  });

  it('closes a window it opened, and only asks for windows it holds', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const { tab } = await openSite(host);
    await host.dispatch({ type: 'closeTabs', tabIds: [tab.id] });
    expect(b.windows.get(`orchestab_${tab.id}`)!.closed).toBe(true);
    expect(host.getState().tabs[tab.id]).toBeUndefined();

    // A page loaded later holds no window: closing must not open a blank one to find it.
    const { tab: other } = await openSite(host, 'https://example.org/');
    const later = b.page();
    const opened = b.opened.length;
    expect((await later.dispatch({ type: 'closeTabs', tabIds: [other.id] })).notices).toEqual([]);
    expect(b.opened).toHaveLength(opened);
    expect(later.getState().tabs[other.id]).toBeUndefined();
  });

  it('opens a closed tab again on undo', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const { tab } = await openSite(host);
    await host.dispatch({ type: 'closeTabs', tabIds: [tab.id] });
    expect((await host.dispatch({ type: 'undo' })).notices).toEqual([]);
    expect(host.getState().tabs[tab.id]?.status).toBe('open');
    const reopened = b.windows.get(`orchestab_${tab.id}`)!;
    expect(reopened.closed).toBe(false);
    expect(reopened.navigations).toEqual([SITE]);
  });

  it('moves tabs to Inactive by hand and leaves them there', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const { tab } = await openSite(host);
    await host.dispatch({ type: 'stashTabs', tabIds: [tab.id] });
    expect(host.getState().tabs[tab.id]!.status).toBe('inactive');
    expect(b.windows.get(`orchestab_${tab.id}`)!.closed).toBe(true);
  });

  it('persists to localStorage and follows the storage event from another page', async () => {
    const b = new FakeBrowser();
    const first = b.page();
    const { tab } = await openSite(first);
    expect(stored(b).tabs[tab.id]!.url).toBe(SITE);

    const second = b.page(); // a reload, or another tab with the page
    expect(second.getState()).toEqual(first.getState());

    let told = 0;
    first.subscribe(() => { told += 1; });
    await second.dispatch({ type: 'createWorkspace', name: 'Second' });
    expect(told).toBe(1);
    expect(Object.values(first.getState().workspaces).map((w) => w.name).sort()).toEqual(['Main', 'Second']);
  });

  it('keeps its state when another page writes something unreadable', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const before = host.getState();
    const other = b.env();
    other.storage.setItem(STATE_KEY, '{"version":1');
    expect(host.getState()).toBe(before);
  });

  it('a full localStorage shows a notice and keeps the in-memory state', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const saved = b.storage.getItem(STATE_KEY);
    b.storage.quota = 0;
    const answer = await host.dispatch({ type: 'createWorkspace', name: 'Unsaved' });
    expect(answer).toEqual({ notices: [STORAGE_FULL], refused: true });
    expect(Object.values(host.getState().workspaces).map((w) => w.name)).toContain('Unsaved');
    expect(b.storage.getItem(STATE_KEY)).toBe(saved);

    b.storage.quota = Infinity; // room again: the next change saves everything
    expect(await host.dispatch({ type: 'createWorkspace', name: 'Saved' })).toEqual({ notices: [] });
    expect(Object.values(stored(b).workspaces).map((w) => w.name)).toEqual(expect.arrayContaining(['Unsaved', 'Saved']));
  });

  it('after a failed save, keeps its unsaved state over a change from another page, and writes it next', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const other = b.page();
    const notices: string[] = [];
    host.onNotice((m) => notices.push(m));
    b.storage.quota = 0;
    await host.dispatch({ type: 'createWorkspace', name: 'Unsaved' });
    b.storage.quota = Infinity;
    await other.dispatch({ type: 'createWorkspace', name: 'Other' });
    const names = (s: AppState) => Object.values(s.workspaces).map((w) => w.name).sort();
    expect(names(host.getState())).toEqual(['Main', 'Unsaved']);
    expect(notices).toEqual([STORAGE_FULL]);

    expect(await host.dispatch({ type: 'createWorkspace', name: 'Next' })).toEqual({ notices: [] });
    expect(names(stored(b))).toEqual(['Main', 'Next', 'Unsaved']); // the last write wins
    await other.dispatch({ type: 'createWorkspace', name: 'Later' }); // saved again: other pages are followed
    expect(names(host.getState())).toEqual(['Later', 'Main', 'Next', 'Unsaved']);
  });

  it('leaves unreadable saved data untouched when no copy of it fits, and saves nothing over it', async () => {
    const b = new FakeBrowser();
    const saved = JSON.stringify({ version: 2, pad: 'x'.repeat(20_000) }); // from a newer build, say
    b.storage.setItem(STATE_KEY, saved);
    b.storage.quota = 10_000; // a fresh state fits; a copy of the saved one does not
    const host = b.page();
    const notices: string[] = [];
    host.onNotice((m) => notices.push(m));
    expect(notices).toEqual([DATA_LEFT_UNTOUCHED]);
    expect(b.storage.getItem(STATE_KEY)).toBe(saved);
    expect([...b.storage.items.keys()].filter((k) => k.startsWith(`${STATE_KEY}.corrupt.`))).toEqual([]);

    expect(await host.dispatch({ type: 'createWorkspace', name: 'Here' })).toEqual({ notices: [DATA_LEFT_UNTOUCHED], refused: true });
    expect(Object.values(host.getState().workspaces).map((w) => w.name)).toContain('Here');
    expect(b.storage.getItem(STATE_KEY)).toBe(saved);
    const backup = createInitialState({ now: 0, newId: () => crypto.randomUUID() });
    expect(await host.dispatch({ type: 'replaceState', state: backup })).toEqual({ notices: [DATA_LEFT_UNTOUCHED], refused: true });
    expect(b.storage.getItem(STATE_KEY)).toBe(saved);
  });

  it('keeps a copy of unreadable saved data and starts fresh, with a notice', () => {
    const b = new FakeBrowser();
    b.storage.setItem(STATE_KEY, '{"version":2}');
    const host = b.page();
    const notices: string[] = [];
    host.onNotice((m) => notices.push(m));
    expect(notices).toEqual(["The saved data couldn't be read. A copy of it was kept and Orchestab started fresh."]);
    const copies = [...b.storage.items].filter(([k]) => k.startsWith(`${STATE_KEY}.corrupt.`));
    expect(copies.map(([, v]) => v)).toEqual(['{"version":2}']);
    expect(Object.keys(host.getState().tabs)).toEqual([]);
    expect(stored(b)).toEqual(host.getState());
  });

  it('imports a backup, keeps what it replaced, and undoes the import', async () => {
    const b = new FakeBrowser();
    const host = b.page();
    const { tab } = await openSite(host);
    const before = host.getState();
    const undoable: boolean[] = [];
    host.onImportUndoable((u) => undoable.push(u));

    let n = 0;
    const ctx = { now: 1, newId: () => `b${++n}` };
    const imported = apply(createInitialState(ctx), { type: 'openUrl', url: 'https://imported.example/' }, ctx).state;
    expect(await host.dispatch({ type: 'replaceState', state: imported })).toEqual({ notices: [] });
    expect(Object.values(host.getState().tabs).map((t) => [t.url, t.status])).toEqual([['https://imported.example/', 'ghost']]);
    expect(JSON.parse(b.storage.getItem(BEFORE_IMPORT_KEY)!)).toEqual(before);
    expect(b.opened).toHaveLength(1); // an import opens nothing

    expect(await host.undoImport()).toEqual({ notices: [] });
    expect(host.getState()).toEqual(before);
    expect(host.getState().tabs[tab.id]).toBeDefined();
    expect(b.storage.getItem(BEFORE_IMPORT_KEY)).toBeNull();
    expect(undoable).toEqual([false, true, false]);
    expect(await host.undoImport()).toEqual({ notices: ['There is no import to undo'], refused: true });
  });

  it('refuses an import that is not a valid state', async () => {
    const host = new FakeBrowser().page();
    const before = host.getState();
    const broken = { ...before, activeWorkspaceId: 'nowhere' };
    const answer = await host.dispatch({ type: 'replaceState', state: broken } as Command);
    expect(answer.refused).toBe(true);
    expect(answer.notices).toHaveLength(1);
    expect(host.getState()).toBe(before);
  });

  it('gives the icon at the site itself', () => {
    const host = new FakeBrowser().page();
    expect((host as Host).faviconUrl('https://example.com/a/b?c', 32)).toBe('https://example.com/favicon.ico');
    expect((host as Host).faviconUrl('chrome://settings/', 32)).not.toMatch(/^chrome:/);
  });
});
