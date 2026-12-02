import { apply, wasTakenIn } from '../core/apply';
import { createInitialState } from '../core/defaults';
import { parseBackup } from '../core/schema';
import type { Answer, AppState, Command, Ctx, Effect, Id } from '../core/types';
import type { Host } from './Host';

export const STATE_KEY = 'orchestab.state';
export const BEFORE_IMPORT_KEY = 'orchestab.state.beforeImport'; // removed once undone
const CORRUPT_KEY = `${STATE_KEY}.corrupt.`;

export const POPUP_BLOCKED = 'Allow pop-ups for this site';
export const NOT_FROM_WEB = "This address can't be opened from the web version";
export const STORAGE_FULL = "Your browser's storage is full; recent changes are not saved";
const UNREADABLE = "The saved data couldn't be read. A copy of it was kept and Orchestab started fresh.";
export const DATA_LEFT_UNTOUCHED = "The saved data couldn't be read and was left untouched; changes here are not saved";
const NO_IMPORT = 'There is no import to undo';

/** What this page can do with a window it found or opened by name. */
export interface OpenedWindow { readonly closed: boolean; location: { href: string }; focus(): void; close(): void }

/** The browser, as far as the web version uses it. */
export interface WebEnv {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** window.open('', name): the window of that name, or a new blank one; null when pop-ups are blocked. */
  open(name: string): OpenedWindow | null;
  /** Writes to the storage by other pages of this site; `key` is null when it was cleared. */
  onStorage(listener: (key: string | null) => void): () => void;
}

/** A storage that keeps nothing, where the browser refuses this site its own. */
const NO_STORAGE: WebEnv['storage'] = {
  getItem: () => null,
  setItem: () => { throw new Error('No storage'); },
  removeItem: () => {},
};

export function browserEnv(): WebEnv {
  let storage: WebEnv['storage'];
  try {
    storage = window.localStorage;
  } catch {
    storage = NO_STORAGE;
  }
  return {
    storage,
    open: (name) => window.open('', name),
    onStorage: (listener) => {
      const changed = (e: StorageEvent) => { if (e.storageArea === storage) listener(e.key); };
      window.addEventListener('storage', changed);
      return () => window.removeEventListener('storage', changed);
    },
  };
}

const windowName = (tabId: Id) => `orchestab_${tabId}`;

function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** Tiles that were to open and did not stay sleeping, without a window. */
function asGhosts(state: AppState, ids: Id[]): AppState {
  const tabs = { ...state.tabs };
  for (const id of ids) {
    const t = tabs[id];
    if (t?.status === 'open') tabs[id] = { ...t, status: 'ghost' };
  }
  return { ...state, tabs };
}

/** A saved state, when it is one Orchestab can use as it is. */
function readState(json: string | null): AppState | undefined {
  if (json === null) return undefined;
  let state: unknown;
  try {
    state = JSON.parse(json);
  } catch {
    return undefined;
  }
  // The same check as a backup; the state itself is kept as it was saved, open tabs open.
  return parseBackup(JSON.stringify({ app: 'orchestab', state })).ok ? state as AppState : undefined;
}

/**
 * Orchestab as an ordinary web page. It runs the same core as the extension, keeps the state in localStorage and
 * opens each tile's site in a window named after the tile, so a second click finds that window instead of opening
 * another. It cannot see those windows: a tile stays until the user closes or moves it.
 *
 * Every command is handled at once, before dispatch returns: a window may only be opened inside the click.
 * Two pages changing the state at the same time: the last write wins.
 */
export class WebHost implements Host {
  readonly capabilities = { sleep: false, liveTabs: false, chromeGroups: false, newTabOverride: false };
  readonly mode = 'app';
  readonly ready = Promise.resolve();
  private state: AppState;
  private readonly listeners = new Set<() => void>();
  private readonly noticeListeners = new Set<(message: string) => void>();
  private readonly undoableListeners = new Set<(undoable: boolean) => void>();
  private readonly waitingNotices: string[] = []; // until a listener comes
  /** The windows this page opened or found, by tile: the only ones it can close. */
  private readonly windows = new Map<Id, OpenedWindow>();
  /** The state here has changes the storage has not: changes of other pages do not replace it. */
  private unsaved = false;
  /** The storage holds saved data that could not be read nor copied: nothing is written over it. */
  private leftUntouched = false;

  constructor(private readonly env: WebEnv = browserEnv()) {
    const saved = env.storage.getItem(STATE_KEY);
    const state = readState(saved);
    this.state = state ?? createInitialState(this.ctx());
    if (!state && saved !== null) {
      if (this.tryWrite(`${CORRUPT_KEY}${Date.now()}`, saved)) {
        this.waitingNotices.push(UNREADABLE);
      } else {
        this.leftUntouched = true;
        this.unsaved = true;
        this.waitingNotices.push(DATA_LEFT_UNTOUCHED);
      }
    }
    if (!state && !this.leftUntouched) {
      const notices: string[] = [];
      this.save(notices);
      this.waitingNotices.push(...notices);
    }
    env.onStorage((key) => this.changedElsewhere(key));
  }

  getState = (): AppState => this.state;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  dispatch(command: Command): Promise<Answer> {
    return Promise.resolve(this.run(command));
  }

  onNotice(listener: (message: string) => void): () => void {
    this.noticeListeners.add(listener);
    for (const message of this.waitingNotices.splice(0)) listener(message);
    return () => { this.noticeListeners.delete(listener); };
  }

  onImportUndoable(listener: (undoable: boolean) => void): () => void {
    this.undoableListeners.add(listener);
    listener(this.kept() !== undefined);
    return () => { this.undoableListeners.delete(listener); };
  }

  undoImport(): Promise<Answer> {
    if (this.leftUntouched) return Promise.resolve({ notices: [DATA_LEFT_UNTOUCHED], refused: true });
    const previous = this.kept();
    if (!previous) return Promise.resolve({ notices: [NO_IMPORT], refused: true });
    this.state = previous;
    const notices: string[] = [];
    const stored = this.save(notices);
    if (stored) this.env.storage.removeItem(BEFORE_IMPORT_KEY);
    this.emit();
    this.tellUndoable();
    return Promise.resolve(stored ? { notices } : { notices, refused: true });
  }

  faviconUrl = (url: string): string => (isWebUrl(url) ? `${new URL(url).origin}/favicon.ico` : 'data:,'); // data:, fails: a letter

  // Commands

  private ctx(): Ctx {
    return { now: Date.now(), newId: () => crypto.randomUUID() };
  }

  private run(command: Command): Answer {
    if (command.type === 'replaceState') return this.replace(command.state);
    const before = this.state;
    const { state: next, effects } = apply(before, command, this.ctx());
    const notices: string[] = [];
    const unopened = this.perform(effects, notices);
    let state = next;
    let refused = false;
    if (unopened.length > 0 && (command.type === 'openUrl' || command.type === 'openTab')) {
      state = before; // no tile for an address that did not open, and a tile that did not open stays as it was
      refused = true;
    } else if (unopened.length > 0) {
      state = asGhosts(next, unopened);
    }
    let stored = true;
    if (state !== before) {
      this.state = state;
      stored = this.save(notices);
      this.emit();
    }
    const answer: Answer = { notices: [...new Set(notices)] };
    return !refused && wasTakenIn(before, state, command) && stored ? answer : { ...answer, refused: true };
  }

  /** An import: checked as a backup is, and the state it replaces kept for an undo. */
  private replace(next: AppState): Answer {
    // An import would be written over the data that was left untouched.
    if (this.leftUntouched) return { notices: [DATA_LEFT_UNTOUCHED], refused: true };
    const checked = parseBackup(JSON.stringify({ app: 'orchestab', state: next }));
    if (!checked.ok) return { notices: [checked.error], refused: true };
    const keptBefore = this.env.storage.getItem(BEFORE_IMPORT_KEY);
    if (!this.tryWrite(BEFORE_IMPORT_KEY, JSON.stringify(this.state))) return { notices: [STORAGE_FULL], refused: true };
    if (!this.tryWrite(STATE_KEY, JSON.stringify(checked.backup.state))) {
      if (keptBefore === null) this.env.storage.removeItem(BEFORE_IMPORT_KEY);
      else this.tryWrite(BEFORE_IMPORT_KEY, keptBefore);
      return { notices: [STORAGE_FULL], refused: true };
    }
    this.state = checked.backup.state;
    this.unsaved = false;
    this.emit();
    this.tellUndoable();
    return { notices: [] };
  }

  // Effects

  /** Gives the tiles whose window could not be shown. */
  private perform(effects: Effect[], notices: string[]): Id[] {
    const unopened: Id[] = [];
    for (const e of effects) {
      switch (e.type) {
        case 'notice': notices.push(e.message); break;
        case 'activate': if (!this.show(e.tab.id, e.tab.url, notices)) unopened.push(e.tab.id); break;
        case 'create': if (!this.show(e.tabId, e.url, notices)) unopened.push(e.tabId); break;
        case 'close': for (const t of e.tabs) this.close(t.id); break;
        // No real tabs to navigate, to close by Chrome id or to put to sleep.
        case 'navigate': case 'closeChromeTab': case 'discard': break;
      }
    }
    return unopened;
  }

  /** Brings the tile's window to the front: found by its name, else opened and sent to the site. */
  private show(tabId: Id, url: string, notices: string[]): boolean {
    if (!isWebUrl(url)) {
      notices.push(NOT_FROM_WEB);
      return false;
    }
    const w = this.env.open(windowName(tabId));
    if (!w) {
      notices.push(POPUP_BLOCKED);
      return false;
    }
    this.windows.set(tabId, w);
    let href: string;
    try {
      href = w.location.href;
    } catch {
      w.focus(); // another origin's page: the site is there already
      return true;
    }
    if (href !== 'about:blank') {
      w.focus();
      return true;
    }
    // The opener stays: with it cut, Chrome no longer finds the window by its name and every click opened another.
    w.location.href = url;
    return true;
  }

  /** Best effort: only a window this page holds. Asking for one by name would open a blank one where there is none. */
  private close(tabId: Id): void {
    const w = this.windows.get(tabId);
    this.windows.delete(tabId);
    try {
      if (w && !w.closed) w.close();
    } catch { /* gone already */ }
  }

  // Storage

  private tryWrite(key: string, value: string): boolean {
    try {
      this.env.storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  /** Writes the whole state. When the storage is full, the state stays in memory and the next change tries again. */
  private save(notices: string[]): boolean {
    if (this.leftUntouched) {
      notices.push(DATA_LEFT_UNTOUCHED);
      return false;
    }
    this.unsaved = !this.tryWrite(STATE_KEY, JSON.stringify(this.state));
    if (this.unsaved) notices.push(STORAGE_FULL);
    return !this.unsaved;
  }

  private kept(): AppState | undefined {
    return readState(this.env.storage.getItem(BEFORE_IMPORT_KEY));
  }

  private changedElsewhere(key: string | null): void {
    if (this.unsaved && (key === null || key === STATE_KEY)) {
      // What is here wins at the next write; until then it is shown, and the reason told again.
      this.notify(this.leftUntouched ? DATA_LEFT_UNTOUCHED : STORAGE_FULL);
    } else if (key === null || key === STATE_KEY) {
      const state = readState(this.env.storage.getItem(STATE_KEY));
      if (state) {
        this.state = state;
        this.emit();
      }
    }
    if (key === null || key === BEFORE_IMPORT_KEY) this.tellUndoable();
  }

  private notify(message: string): void {
    if (this.noticeListeners.size === 0) this.waitingNotices.push(message);
    for (const listener of [...this.noticeListeners]) listener(message);
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private tellUndoable(): void {
    const undoable = this.kept() !== undefined;
    for (const listener of [...this.undoableListeners]) listener(undoable);
  }
}
