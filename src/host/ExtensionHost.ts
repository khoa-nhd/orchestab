import { appStateSchema, fillSettings } from '../core/schema';
import type { Remote } from '../core/suggest';
import type { Answer, AppState, Command } from '../core/types';
import type { Host } from './Host';
import { fetchRemote } from './remoteSuggestions';

const NOTICES_SEEN = 'noticesSeenAt'; // in localStorage, which all pages of the extension share
const BEFORE_IMPORT = 'state.beforeImport'; // written by the engine; null once undone

/** The page's view of the engine in the service worker, which alone writes the state. */
export class ExtensionHost implements Host {
  readonly mode: Host['mode'] = location.pathname === '/newtab.html' ? 'newtab' : 'app';
  readonly ready: Promise<void>;
  currentWindowId?: number;
  private state: AppState | undefined;
  private readonly listeners = new Set<() => void>();

  constructor() {
    const firstState = new Promise<void>((resolve) => {
      chrome.storage.local.onChanged.addListener(({ state }) => {
        if (!state?.newValue) return;
        fillSettings(state.newValue);
        this.state = state.newValue as AppState;
        resolve();
        for (const listener of [...this.listeners]) listener();
      });
    });
    this.ready = this.start(firstState);
  }

  private async start(firstState: Promise<void>): Promise<void> {
    const [{ state }, currentWindow] = await Promise.all([chrome.storage.local.get('state'), chrome.windows.getCurrent()]);
    this.currentWindowId = currentWindow.id;
    fillSettings(state);
    // Missing or unreadable, the engine is about to write it.
    if (!this.state && appStateSchema.safeParse(state).success) this.state = state as AppState;
    if (!this.state) await firstState;
    if (this.mode === 'newtab' && !this.getState().settings.overrideNewTab) {
      // This page's own tab, which need not be the selected one (a New Tab opened in the background).
      const tab = await chrome.tabs.getCurrent();
      if (tab?.id !== undefined) {
        await chrome.tabs.update(tab.id, { url: 'chrome://new-tab-page' });
        await new Promise(() => {}); // this page is on its way out
      }
    }
  }

  getState(): AppState {
    if (!this.state) throw new Error('The state is not loaded yet');
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async dispatch(command: Command): Promise<Answer> {
    try {
      const answer = await chrome.runtime.sendMessage({ type: 'dispatch', command }) as Answer | undefined;
      if (answer && Array.isArray(answer.notices)) return answer;
      return { notices: ['That did not work. Please try again.'], refused: true }; // the worker did not get to it
    } catch {
      return { notices: ['Orchestab was updated. Reload this page.'], refused: true };
    }
  }

  /** The engine's own notices, each on one page: the one the user looks at, or the next to be looked at. */
  onNotice(listener: (message: string) => void): () => void {
    const show = async () => {
      if (document.visibilityState !== 'visible') return;
      const { notices = [] } = await chrome.storage.session.get('notices') as { notices?: { at: number; message: string }[] };
      const seen = Number(localStorage.getItem(NOTICES_SEEN)) || 0;
      const fresh = notices.filter((n) => n.at > seen);
      if (fresh.length === 0) return;
      localStorage.setItem(NOTICES_SEEN, String(Math.max(...fresh.map((n) => n.at))));
      for (const { message } of fresh) listener(message);
    };
    const changed = (changes: { notices?: unknown }) => { if (changes.notices) void show(); };
    const visible = () => void show();
    chrome.storage.session.onChanged.addListener(changed);
    document.addEventListener('visibilitychange', visible);
    void show();
    return () => {
      chrome.storage.session.onChanged.removeListener(changed);
      document.removeEventListener('visibilitychange', visible);
    };
  }

  onImportUndoable(listener: (undoable: boolean) => void): () => void {
    let live = true;
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (live && changes[BEFORE_IMPORT]) listener(changes[BEFORE_IMPORT].newValue != null);
    };
    chrome.storage.local.onChanged.addListener(changed);
    void chrome.storage.local.get(BEFORE_IMPORT).then((found) => { if (live) listener(found[BEFORE_IMPORT] != null); });
    return () => {
      live = false;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }

  async undoImport(): Promise<Answer> {
    try {
      const answer = await chrome.runtime.sendMessage({ type: 'undoImport' }) as Answer | undefined;
      if (answer && Array.isArray(answer.notices)) return answer;
      return { notices: ['That did not work. Please try again.'], refused: true };
    } catch {
      return { notices: ['Orchestab was updated. Reload this page.'], refused: true };
    }
  }

  /** From this page directly: it may use chrome.history and fetch, no round trip to the worker. */
  suggest(query: string, options: { google: boolean; signal: AbortSignal }): Promise<Remote> {
    return fetchRemote(query, options, { history: (q) => chrome.history.search(q), fetch: (...args) => fetch(...args) });
  }

  faviconUrl(url: string, size: number): string {
    return chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(url)}&size=${size}`);
  }
}
