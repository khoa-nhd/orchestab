import { apply, wasTakenIn } from '../core/apply';
import { discountDowntime, keepsAwake, planAutopilot } from '../core/autopilot';
import { isLive } from '../core/commands/lifecycle';
import { createInitialState } from '../core/defaults';
import { emptyMemory, mergeGroups, recordCreated, type SyncMemory, type SyncOp } from '../core/groupSync';
import { beginSession, ingest, isHiddenUrl, type IngestInfo, type Snapshot } from '../core/ingest';
import { fillSettings, parseBackup } from '../core/schema';
import type { Answer, AppState, Command, Ctx, Effect, GroupColor, Id, Tab } from '../core/types';
import type { ChromeApi, ChromeTab, StorageApi } from './chromeApi';
import { toSnapshot } from './snapshot';

const DEBOUNCE = 100;
const MAX_WAIT = 1000;
const RETRY = 500;
const MAX_RETRY = 10_000;
const STARTUP = 60_000;
const NAVIGATION = 10_000;
const CLOSING = 5_000;
const SYNC_ROUNDS = 3;
const MAX_NOTICES = 5;
const REPEAT = 60 * 60_000;
export const BEFORE_IMPORT = 'state.beforeImport'; // null once undone
export const LAST_SEEN = 'clock.lastSeenAt'; // when the engine last looked at the clock: each tick, and each session start

/** What the engine remembers for one browser session, in chrome.storage.session. */
interface Session {
  started: boolean; startupUntil: number; sleepRestored: boolean;
  sync: SyncMemory; appWins: boolean; workspaceChanged: boolean; // the flags stay set until a sync went through
  pinnedWindows: number[]; // windows that have had their app tab
  closing: Record<number, { since: number; url: string }>; // tabs the engine closed, until Chrome stops listing them
  matchPending: boolean; // the state was replaced: its tiles have yet to be matched to the open tabs by address
  pendingNewTab: Record<number, number>; // New Tab pages sent to a tile's address, with the time
  awake: number[]; // tabs Orchestab told Chrome never to discard by itself
  prior: Id[]; // tiles waiting for their tab: from the session's start, or since their tab left Chrome; a restored tab takes them again
}
export interface Notice { at: number; message: string }

interface Job {
  state: AppState; savedState: AppState | undefined;
  session: Session; savedSession: string;
  notices: string[];
  failed: boolean; // something has to be tried again
}

/** Chrome at one moment. */
interface View { raw: ChromeTab[]; snap: Snapshot; hidden: number[] }

type Created = [groupId: Id, windowId: number, chromeGroupId: number, chromeTabIds: number[], title: string, color: GroupColor];

const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

const freshSession = (): Session => ({
  started: false, startupUntil: 0, sleepRestored: false, sync: structuredClone(emptyMemory), appWins: false,
  workspaceChanged: false, pinnedWindows: [], closing: {}, matchPending: false, pendingNewTab: {}, awake: [], prior: [],
});

function nameOf(t: Tab): string {
  return t.title.trim() || t.url;
}

/** Chrome refuses changes while the user drags a tab, and a window may close at any time: nothing to report. */
function isPassing(error: unknown): boolean {
  return /cannot be edited right now|no window with id/i.test(String(error));
}

/** The address of a tab, or the one it is on its way to. */
function addressOf(t: ChromeTab): string {
  return t.url || t.pendingUrl || '';
}

/** The session memory of a tab follows the tab to its new id. */
function moveMemory(session: Session, from: number, to: number): void {
  const { sync, pendingNewTab, closing } = session;
  for (const record of [sync.membership, sync.windows, pendingNewTab, closing] as Record<number, unknown>[]) {
    if (record[from] === undefined) continue;
    record[to] = record[from];
    delete record[from];
  }
  const swap = (id: number) => (id === from ? to : id);
  for (const [group, ids] of Object.entries(sync.order)) sync.order[Number(group)] = ids.map(swap);
  session.awake = session.awake.map(swap);
}

/**
 * The only writer of the state. Every change is a job in one queue: load, change, save, act on Chrome, take in what
 * Chrome shows now, sync the tab groups.
 */
export class Engine {
  private queue: Promise<unknown> = Promise.resolve();
  private removed = new Map<number, boolean>(); // chromeTabId -> closed by the user
  private replaced: [oldId: number, newId: number][] = [];
  private readonly born = Date.now();
  private activated = new Set<number>(); // tabs activated since the last tab query of discard()
  private browserStart = false;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private firstEventAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private closingTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly api: ChromeApi, private readonly storage: StorageApi) {}

  // Public: events

  /** Reconciles once Chrome has been quiet for a moment. */
  schedule(): void {
    const now = Date.now();
    if (this.timer === undefined) this.firstEventAt = now;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.reconcile();
    }, Math.max(0, Math.min(DEBOUNCE, this.firstEventAt + MAX_WAIT - now)));
  }

  onTabRemoved(chromeTabId: number, isWindowClosing: boolean): void {
    this.removed.set(chromeTabId, !isWindowClosing);
    this.schedule();
  }

  onTabActivated(chromeTabId: number): void {
    this.activated.add(chromeTabId);
    this.schedule();
  }

  onTabReplaced(addedTabId: number, removedTabId: number): void {
    this.replaced.push([removedTabId, addedTabId]);
    this.schedule();
  }

  /** The browser has started, as opposed to the extension being installed, updated or reloaded. */
  browserStarted(): void {
    this.browserStart = true;
    this.queue = this.queue.then(() => this.storage.session.set({ sleepRestored: true })).catch(() => {}); // the field remains
    this.schedule();
  }

  // Public: jobs. None of them ever rejects.

  async dispatch(command: Command, sender?: Ctx['sender']): Promise<Answer> {
    const outcome = { stored: false };
    const notices = await this.run((job) => this.handle(job, command, outcome, sender));
    return outcome.stored ? { notices } : { notices, refused: true };
  }

  /** Puts back the state an import replaced, once: the import then cannot be undone again. */
  async undoImport(): Promise<Answer> {
    const outcome = { stored: false };
    const notices = await this.run(async (job) => {
      const { [BEFORE_IMPORT]: previous } = await this.storage.local.get(BEFORE_IMPORT);
      if (previous === undefined || previous === null) {
        job.notices.push('There is no import to undo');
        return;
      }
      await this.handle(job, { type: 'replaceState', state: previous as AppState }, outcome, undefined, false);
      if (outcome.stored) await this.storage.local.set({ [BEFORE_IMPORT]: null });
    });
    return outcome.stored ? { notices } : { notices, refused: true };
  }

  async reconcile(info: Partial<IngestInfo> = {}): Promise<void> {
    await this.runInBackground((job) => this.settle(job, info));
  }

  /** The autopilot's turn. */
  async tick(): Promise<void> {
    await this.runInBackground(async (job) => {
      await this.keepTime(job);
      await this.settle(job);
      const { sleepIds, inactiveIds } = planAutopilot(job.state, Date.now());
      if (sleepIds.length > 0) await this.execute(job, { type: 'sleepTabs', tabIds: sleepIds }, undefined, true);
      // While Chrome may still be restoring tabs, a ghost's tab can turn up any moment.
      const stash = inactiveIds.length > 0 && Date.now() >= job.session.startupUntil;
      if (stash) await this.execute(job, { type: 'stashTabs', tabIds: inactiveIds });
      if (sleepIds.length > 0 || stash) await this.settle(job);
    });
  }

  async setDirty(chromeTabId: number, value: boolean): Promise<void> {
    await this.runInBackground(async (job) => {
      // First, or an address change that is still to be taken in would clear the flag again.
      try {
        await this.settle(job);
      } catch (e) {
        this.fail(job, "Chrome's tabs couldn't be read", e);
      }
      const t = Object.values(job.state.tabs).find((x) => isLive(x) && x.chromeTabId === chromeTabId);
      if (t && t.dirty !== value) this.patchTab(job, t.id, { dirty: value });
    });
  }

  /** Shows the app tab of the window, or of the last one when that is not a normal window. */
  async openApp(windowId?: number): Promise<void> {
    await this.runInBackground(async (job) => {
      try {
        const raw = await this.api.tabs();
        const target = raw.some((t) => t.windowId === windowId) ? windowId : await this.api.lastWindow();
        if (target === undefined) {
          await this.api.createWindow(this.appUrl);
          return;
        }
        const existing = raw.find((t) => t.windowId === target && this.isAppTab(t));
        if (existing) await this.api.updateTab(existing.id, { active: true });
        else await this.createAppTab(job, target, true);
        await this.api.focusWindow(target);
      } catch (e) {
        this.fail(job, "Orchestab couldn't be opened", e);
      }
    });
  }

  // Queue, loading and saving

  private run(work: (job: Job) => Promise<void>): Promise<string[]> {
    const result = this.queue.then(async () => {
      const notices: string[] = [];
      let failed = false;
      try {
        const job = await this.load(notices);
        await work(job);
        await this.commit(job);
        failed = job.failed;
      } catch (e) {
        notices.push(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`);
        failed = true;
      }
      if (failed) this.retry();
      else this.failures = 0;
      return [...new Set(notices)];
    });
    this.queue = result;
    return result;
  }

  private async runInBackground(work: (job: Job) => Promise<void>): Promise<void> {
    const notices = await this.run(work);
    if (notices.length === 0) return;
    this.queue = this.queue.then(() => this.publish(notices)).catch(() => {}); // there is nowhere left to report it
    await this.queue;
  }

  /** Keeps the last notices for the page. The same one is not repeated within the hour. */
  private async publish(messages: string[]): Promise<void> {
    const now = Date.now();
    const { notices: list = [] } = await this.storage.session.get('notices') as { notices?: Notice[] };
    const fresh = messages.filter((m) => !list.some((n) => n.message === m && now - n.at < REPEAT));
    if (fresh.length === 0) return;
    await this.storage.session.set({ notices: [...list, ...fresh.map((message) => ({ at: now, message }))].slice(-MAX_NOTICES) });
  }

  private retry(): void {
    if (this.retryTimer !== undefined) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.reconcile();
    }, Math.min(RETRY * 2 ** this.failures++, MAX_RETRY));
  }

  private ctx(sender?: Ctx['sender']): Ctx {
    return { now: Date.now(), newId: () => crypto.randomUUID(), ...(sender ? { sender } : {}) };
  }

  private async load(notices: string[]): Promise<Job> {
    const { state: stored } = await this.storage.local.get('state');
    let state: AppState | undefined;
    if (stored !== undefined) {
      fillSettings(stored); // a state saved by 0.1.0 lacks the newer settings
      if (parseBackup(JSON.stringify({ app: 'orchestab', state: stored })).ok) {
        state = stored as AppState;
      } else {
        await this.storage.local.set({ [`state.corrupt.${Date.now()}`]: stored });
        notices.push("The saved data couldn't be read. A copy of it was kept and Orchestab started fresh.");
      }
    }
    const session = { ...freshSession(), ...await this.storage.session.get(null) as Partial<Session> & { notices?: Notice[] } };
    delete session.notices; // written by publish() alone
    const job: Job = {
      state: state ?? createInitialState(this.ctx()), savedState: state, session, savedSession: JSON.stringify(session),
      notices, failed: false,
    };
    if (!session.started) {
      await this.startSession(job);
    } else if (!state) {
      session.sync = structuredClone(emptyMemory); // it speaks of groups that are gone
      await this.saveSession(job);
    }
    return job;
  }

  /** The first job of a browser session. No tile has a real tab until Chrome's tabs are taken in. */
  private async startSession(job: Job): Promise<void> {
    await delay(Math.max(0, this.born + DEBOUNCE - Date.now())); // by then browserStarted() has been called, if at all
    job.state = beginSession(job.state);
    job.session.prior = Object.values(job.state.tabs).filter((t) => t.status === 'ghost').map((t) => t.id);
    await this.keepTime(job); // saves the state first: without it a tile could take a tab of this session for its own
    job.session.started = true;
    job.session.startupUntil = Date.now() + STARTUP;
    job.session.sleepRestored ||= this.browserStart;
    await this.commit(job);
    await this.settle(job);
  }

  /** Idle time counts only while the browser runs: a long gap since the engine last looked is not use. */
  private async keepTime(job: Job): Promise<void> {
    const now = Date.now();
    const { [LAST_SEEN]: last } = await this.storage.local.get(LAST_SEEN);
    if (typeof last === 'number') job.state = discountDowntime(job.state, last, now);
    // Together, so that a gap is never taken off twice.
    await this.storage.local.set(job.state === job.savedState ? { [LAST_SEEN]: now } : { state: job.state, [LAST_SEEN]: now });
    job.savedState = job.state;
  }

  private async saveState(job: Job): Promise<void> {
    if (job.state === job.savedState) return;
    await this.storage.local.set({ state: job.state });
    job.savedState = job.state;
  }

  private async saveSession(job: Job): Promise<void> {
    const session = JSON.stringify(job.session);
    if (session === job.savedSession) return;
    await this.storage.session.set({ ...job.session });
    job.savedSession = session;
  }

  private async commit(job: Job): Promise<void> {
    await this.saveState(job);
    await this.saveSession(job);
  }

  private patchTab(job: Job, id: Id, patch: Partial<Tab>): void {
    const t = job.state.tabs[id];
    if (t) job.state = { ...job.state, tabs: { ...job.state.tabs, [id]: { ...t, ...patch } } };
  }

  /** The tile's tab could not be opened. */
  private toGhost(job: Job, id: Id): void {
    const t = job.state.tabs[id];
    if (!t) return;
    const { chromeTabId: _c, windowId: _w, ...rest } = t;
    const ghost: Tab = { ...rest, status: 'ghost', active: false, audible: false, dirty: false };
    job.state = { ...job.state, tabs: { ...job.state.tabs, [id]: ghost } };
  }

  private fail(job: Job, message: string, error: unknown): void {
    if (!isPassing(error)) job.notices.push(message);
    job.failed = true;
  }

  // Commands

  /** `keep`: a replaced state is kept, for an undo of the import. */
  private async handle(job: Job, command: Command, outcome: { stored: boolean }, sender?: Ctx['sender'], keep = true): Promise<void> {
    let toRun = command;
    if (command.type === 'replaceState') {
      const checked = parseBackup(JSON.stringify({ app: 'orchestab', state: command.state }));
      if (!checked.ok) {
        job.notices.push(checked.error);
        return;
      }
      toRun = { type: 'replaceState', state: checked.backup.state };
      if (keep) return this.replaceKeeping(job, toRun, outcome);
    }
    const before = job.state;
    await this.execute(job, toRun, sender);
    outcome.stored = wasTakenIn(before, job.state, toRun); // whatever may go wrong from here on
    await this.settle(job);
  }

  /** Replaces the state, keeping the one it replaces for an undo. If the new one is not stored, what was kept stays. */
  private async replaceKeeping(job: Job, command: Extract<Command, { type: 'replaceState' }>, outcome: { stored: boolean }): Promise<void> {
    const { [BEFORE_IMPORT]: kept } = await this.storage.local.get(BEFORE_IMPORT);
    await this.storage.local.set({ [BEFORE_IMPORT]: job.state });
    const putBack = () => this.storage.local.set({ [BEFORE_IMPORT]: kept ?? null });
    const saved = job.savedState;
    try {
      await this.execute(job, command);
    } catch (e) {
      if (job.savedState === saved) await putBack().catch(() => {}); // nothing new stored; the first error is the one told
      throw e;
    }
    outcome.stored = true; // stored by execute; whatever may go wrong from here on
    await this.settle(job);
  }

  /** What the next settle has to know about a command's change. It stays in the session until that has succeeded. */
  private async announce(job: Job, command: Command, next: AppState): Promise<void> {
    const { state: { activeWorkspaceId, settings: before }, session } = job;
    const replacing = command.type === 'replaceState';
    if (next.activeWorkspaceId !== activeWorkspaceId) session.workspaceChanged = true;
    if (replacing || (next.settings.syncChromeGroups && !before.syncChromeGroups)) {
      session.sync = structuredClone(emptyMemory);
      session.appWins = !replacing;
    }
    if (replacing) session.matchPending = true;
    if (next.settings.pinAppTab && !before.pinAppTab) session.pinnedWindows = [];
    await this.saveSession(job); // before the state: the worker can be killed between the two
  }

  private async execute(job: Job, command: Command, sender?: Ctx['sender'], autopilot = false): Promise<void> {
    const { state, effects } = apply(job.state, command, this.ctx(sender));
    await this.announce(job, command, state);
    job.state = state;
    await this.commit(job);
    await this.perform(job, effects, autopilot);
    await this.commit(job);
  }

  // Effects

  private async perform(job: Job, effects: Effect[], autopilot = false): Promise<void> {
    let activated = true;
    for (const e of effects) {
      switch (e.type) {
        case 'notice': if (!autopilot) job.notices.push(e.message); break;
        case 'activate': activated = await this.activate(job, e.tab); break;
        case 'create': await this.create(job, e); break;
        case 'navigate': await this.navigate(job, e); break;
        case 'close': await this.close(job, e.tabs.flatMap((t) => t.chromeTabId ?? [])); break;
        case 'closeChromeTab': if (activated) await this.close(job, [e.chromeTabId], true); break;
        case 'discard': await this.discard(job, e.tabs, autopilot); break;
      }
    }
  }

  private async activate(job: Job, tab: Tab): Promise<boolean> {
    if (tab.chromeTabId === undefined) return true;
    try {
      const { windowId } = await this.api.updateTab(tab.chromeTabId, { active: true });
      await this.api.focusWindow(windowId);
      return true;
    } catch (e) {
      this.fail(job, `Couldn't switch to ${nameOf(tab)}`, e);
      return false;
    }
  }

  private async create(job: Job, e: Extract<Effect, { type: 'create' }>): Promise<void> {
    try {
      const raw = await this.api.tabs();
      const windowId = raw.some((t) => t.windowId === e.windowId) ? e.windowId : await this.api.lastWindow();
      const made = windowId === undefined
        ? await this.api.createWindow(e.url)
        : await this.api.createTab({ url: e.url, active: e.active, windowId });
      this.patchTab(job, e.tabId, { chromeTabId: made.id, windowId: made.windowId });
      await this.commit(job);
    } catch (error) {
      if (job.state.tabs[e.tabId]?.chromeTabId !== undefined) throw error; // opened, but not saved
      this.toGhost(job, e.tabId);
      this.fail(job, `Couldn't open ${e.url}`, error);
    }
  }

  private async navigate(job: Job, e: Extract<Effect, { type: 'navigate' }>): Promise<void> {
    job.session.pendingNewTab[e.chromeTabId] = Date.now();
    await this.commit(job);
    try {
      await this.api.updateTab(e.chromeTabId, { url: e.url });
    } catch (error) {
      delete job.session.pendingNewTab[e.chromeTabId];
      this.toGhost(job, e.tabId);
      this.fail(job, `Couldn't open ${e.url}`, error);
    }
  }

  /** Closes tabs for good, leaving an app tab in a window that would be empty: closing it could quit Chrome. */
  private async close(job: Job, ids: number[], windowsToo = false): Promise<void> {
    if (ids.length === 0) return;
    let raw: ChromeTab[];
    try {
      raw = await this.api.tabs();
    } catch (e) {
      this.fail(job, "Some tabs couldn't be closed", e);
      return;
    }
    const going = new Set([...ids, ...Object.keys(job.session.closing).map(Number)]);
    const spared = new Set<number>();
    for (const windowId of new Set(raw.filter((t) => ids.includes(t.id)).map((t) => t.windowId))) {
      if (windowsToo || raw.some((t) => t.windowId === windowId && !going.has(t.id))) continue;
      try {
        await this.createAppTab(job, windowId, false);
      } catch (e) {
        this.fail(job, "Some tabs couldn't be closed", e);
        for (const t of raw) if (t.windowId === windowId) spared.add(t.id);
      }
    }
    const closing = ids.filter((id) => !spared.has(id));
    const since = Date.now();
    for (const t of raw) if (closing.includes(t.id)) job.session.closing[t.id] = { since, url: addressOf(t) };
    await this.commit(job);
    await Promise.all(closing.map(async (id) => {
      try {
        await this.api.closeTab(id);
      } catch (e) {
        delete job.session.closing[id];
        this.fail(job, "Some tabs couldn't be closed", e);
      }
    }));
  }

  private async discard(job: Job, tabs: Tab[], autopilot: boolean): Promise<void> {
    this.activated.clear();
    const raw = await this.api.tabs().catch(() => undefined);
    const byId = new Map(raw?.map((t) => [t.id, t]));
    for (const t of tabs) {
      const { chromeTabId } = t;
      if (chromeTabId === undefined) continue;
      let active = false;
      try {
        if (!raw) throw new Error("Chrome's tabs could not be read");
        const now = byId.get(chromeTabId);
        active = (now?.active ?? false) || this.activated.has(chromeTabId); // Chrome would discard an active tab too
        if (active) throw new Error('The tab is active');
        if (now?.discarded) continue;
        if (now?.url === '') throw new Error('The tab has no page yet'); // it could lose its address
        const newId = await this.api.discardTab(chromeTabId);
        if (job.state.tabs[t.id]?.chromeTabId === chromeTabId) this.patchTab(job, t.id, { chromeTabId: newId });
        if (newId !== chromeTabId) moveMemory(job.session, chromeTabId, newId);
      } catch (e) {
        if (job.state.tabs[t.id]?.status === 'asleep') this.patchTab(job, t.id, { status: 'open' });
        if (!active) this.fail(job, `Couldn't put ${nameOf(t)} to sleep`, e);
        else if (!autopilot) job.notices.push("The active tab can't be put to sleep");
      }
    }
  }

  // Taking in what Chrome shows

  /** Brings the state in line with Chrome, then the Chrome groups in line with the state, then the app tabs. */
  private async settle(job: Job, info: Partial<IngestInfo> = {}): Promise<void> {
    const seen = await this.observe(job);
    let view: View = seen;
    const { matchPending } = job.session;
    const startup = matchPending || Date.now() < job.session.startupUntil;
    for (const [from, to] of seen.replaced) moveMemory(job.session, from, to);
    const { state, effects } = ingest(job.state, view.snap, {
      closedByUser: [...seen.closedByUser, ...info.closedByUser ?? []],
      replaced: [...seen.replaced, ...info.replaced ?? []],
      hidden: [...view.hidden, ...info.hidden ?? []],
      startup: info.startup ?? startup,
      prior: job.session.prior,
      sleepRestored: info.sleepRestored ?? (startup && !matchPending && job.session.sleepRestored),
    }, this.ctx());
    // A tile whose tab just left Chrome waits for it too: a window Chrome brings back (Restore, Ctrl+Shift+T, or Chrome
    // reopened while it kept running in the background) takes its tiles again instead of a second set appearing.
    const wasLive = (id: Id) => { const t = job.state.tabs[id]; return t !== undefined && isLive(t); };
    const left = Object.values(state.tabs).filter((t) => t.status === 'ghost' && wasLive(t.id)).map((t) => t.id);
    job.state = state;
    job.session.prior = [...new Set([...job.session.prior, ...left])]
      .filter((id) => state.tabs[id]?.status === 'ghost'); // once it has a tab again, it is no longer waiting
    await this.saveState(job);
    job.session.matchPending = false;
    await this.saveSession(job);
    for (const id of seen.removed) this.removed.delete(id);
    this.replaced.splice(0, seen.replaced.length);
    if (effects.length > 0) {
      await this.perform(job, effects, true);
      await this.commit(job);
      view = await this.look(job);
    }
    await this.syncGroups(job, view);
    await this.ensureAppTabs(job, view.raw);
    await this.keepAwake(job, view.raw);
  }

  /**
   * Never sleep reaches Chrome: those tabs are not discarded by Chrome's Memory Saver either. A tab gets Chrome's
   * default back only if Orchestab took it away; one another extension keeps awake is left as it is.
   */
  private async keepAwake(job: Job, raw: ChromeTab[]): Promise<void> {
    const { state, session } = job;
    const wanted = new Set(Object.values(state.tabs)
      .filter((t) => isLive(t) && t.chromeTabId !== undefined && keepsAwake(state, t))
      .map((t) => t.chromeTabId!));
    const listed = new Set(raw.map((t) => t.id));
    const ours = new Set(session.awake.filter((id) => listed.has(id)));
    for (const t of raw) {
      const want = wanted.has(t.id);
      if (want ? !t.autoDiscardable : !ours.has(t.id)) continue; // already so, or never Orchestab's
      try {
        if (want || !t.autoDiscardable) await this.api.updateTab(t.id, { autoDiscardable: !want });
        if (want) ours.add(t.id);
        else ours.delete(t.id);
      } catch (e) {
        if (!/no tab with id/i.test(String(e))) this.fail(job, "Chrome couldn't be told which tabs never sleep", e); // gone: nothing to do
      }
    }
    session.awake = [...ours];
  }

  /** Chrome's tabs and groups as they are now. */
  private async look(job: Job): Promise<View> {
    const { session } = job;
    const raw = await this.api.tabs();
    const groups = await this.api.groups();
    const byId = new Map(raw.map((t) => [t.id, t]));
    this.giveUpClosing(session, byId);
    for (const [key, since] of Object.entries(session.pendingNewTab)) {
      const t = byId.get(Number(key));
      const waiting = t && isHiddenUrl(t.url, this.api.origin) && (t.pendingUrl || Date.now() - since < NAVIGATION);
      if (!waiting) delete session.pendingNewTab[Number(key)];
    }
    const rest = raw.filter((t) => !session.closing[t.id]);
    return { raw, ...toSnapshot(rest, groups, this.api.origin, (id) => session.pendingNewTab[id] !== undefined) };
  }

  /** A closed tab that is still there gets a tile again: its page may have asked the user to stay. */
  private giveUpClosing(session: Session, byId: Map<number, ChromeTab>): void {
    const now = Date.now();
    let next = Infinity;
    for (const [key, { since, url }] of Object.entries(session.closing)) {
      const t = byId.get(Number(key));
      if (!t || addressOf(t) !== url || now - since >= CLOSING) delete session.closing[Number(key)];
      else next = Math.min(next, since + CLOSING - now);
    }
    clearTimeout(this.closingTimer);
    if (next < Infinity) this.closingTimer = setTimeout(() => void this.reconcile(), next);
  }

  /** The same, with the events that explain it. An event can arrive later than the snapshot that shows its result. */
  private async observe(job: Job): Promise<View & { removed: number[]; closedByUser: number[]; replaced: [number, number][] }> {
    const closing = new Set(Object.keys(job.session.closing).map(Number));
    for (let attempt = 0; ; attempt++) {
      const view = await this.look(job);
      const listed = new Set(view.raw.map((t) => t.id));
      const explained = new Set([...this.removed.keys(), ...this.replaced.map(([oldId]) => oldId)]);
      const puzzling = Object.values(job.state.tabs)
        .some((t) => isLive(t) && t.chromeTabId !== undefined && !listed.has(t.chromeTabId) && !explained.has(t.chromeTabId));
      const { tabs, groups } = view.snap;
      const torn = tabs.some((t) => t.chromeGroupId !== -1 && !groups.some((g) => g.chromeGroupId === t.chromeGroupId));
      if (attempt === 0 && (puzzling || torn)) {
        await delay(DEBOUNCE);
        continue;
      }
      // The snapshot is older than a replacement whose old id it still lists: that one, and all after it, must wait.
      const late = this.replaced.findIndex(([oldId]) => listed.has(oldId));
      const replaced = late < 0 ? [...this.replaced] : this.replaced.slice(0, late);
      const removed = [...this.removed.keys()];
      const closedByUser = removed.filter((id) => this.removed.get(id) && !closing.has(id));
      return { ...view, removed, closedByUser, replaced };
    }
  }

  // Chrome groups

  private async syncGroups(job: Job, first: View): Promise<void> {
    const { session } = job;
    if (!job.state.settings.syncChromeGroups) {
      session.appWins = false;
      session.workspaceChanged = false;
      return;
    }
    let { raw, snap } = first;
    for (let round = 0; round < SYNC_ROUNDS; round++) {
      const { appWins, workspaceChanged } = session;
      const merged = mergeGroups(job.state, snap, session.sync, this.ctx(), { appWins, workspaceChanged });
      job.state = merged.state;
      await this.saveState(job);
      let made = 0;
      let after = merged.mem;
      let before = session.sync; // what stays true if a later op fails
      const onCreated = (...created: Created) => {
        made++;
        after = recordCreated(after, ...created);
        before = recordCreated(before, ...created);
      };
      try {
        for (const op of merged.ops) await this.runOp(job, op, raw, onCreated);
      } catch (e) {
        session.sync = before;
        await this.commit(job);
        this.fail(job, "Chrome's tab groups couldn't be updated", e);
        return;
      }
      session.sync = after;
      session.appWins = false;
      session.workspaceChanged = false;
      await this.commit(job);
      if (made === 0) return;
      ({ raw, snap } = await this.look(job));
    }
  }

  private async runOp(job: Job, op: SyncOp, raw: ChromeTab[], onCreated: (...created: Created) => void): Promise<void> {
    switch (op.type) {
      case 'group': {
        if (op.chromeGroupId !== undefined) {
          await this.api.groupTabs(op.chromeTabIds, { groupId: op.chromeGroupId });
          return;
        }
        const id = await this.api.groupTabs(op.chromeTabIds, { windowId: op.windowId });
        const { title, color } = job.state.groups[op.groupId]!;
        const record = (t: string, c: GroupColor) => onCreated(op.groupId, op.windowId, id, op.chromeTabIds, t, c);
        try {
          await this.api.updateGroup(id, { title, color });
        } catch (e) {
          // The memory must say what Chrome shows, or it would look as if the user had renamed the group there.
          const real = (await this.api.groups()).find((g) => g.chromeGroupId === id);
          if (real) record(real.title, real.color);
          throw e;
        }
        record(title, color);
        return;
      }
      case 'ungroup': return this.api.ungroupTabs(op.chromeTabIds);
      case 'update': {
        const { type: _t, chromeGroupId, ...changes } = op;
        // mergeGroups cannot see an active tab that has no tile.
        if (changes.collapsed && raw.some((t) => t.active && t.groupId === chromeGroupId)) delete changes.collapsed;
        if (Object.keys(changes).length > 0) await this.api.updateGroup(chromeGroupId, changes);
        return;
      }
      case 'order': return this.order(op.chromeGroupId, op.chromeTabIds);
    }
  }

  /** Puts the tabs into this order, in the places they take together; other tabs of the group keep theirs. */
  private async order(chromeGroupId: number, chromeTabIds: number[]): Promise<void> {
    const members = (await this.api.tabs()).filter((t) => t.groupId === chromeGroupId).sort((a, b) => a.index - b.index);
    const wanted = new Set(chromeTabIds);
    if (members.filter((t) => wanted.has(t.id)).length !== wanted.size) throw new Error('The tabs are no longer in the group');
    const strip = members.map((t) => t.id);
    const start = members[0]!.index;
    let next = 0;
    const target = strip.map((id) => (wanted.has(id) ? chromeTabIds[next++]! : id));
    for (const [i, id] of target.entries()) {
      if (strip[i] === id) continue;
      await this.api.moveTab(id, start + i);
      strip.splice(strip.indexOf(id), 1);
      strip.splice(i, 0, id);
    }
  }

  // App tabs

  private get appUrl(): string {
    return `${this.api.origin}/app.html`;
  }

  private isAppTab(t: ChromeTab): boolean {
    return [t.url, t.pendingUrl].some((url) => url?.split(/[?#]/)[0] === this.appUrl);
  }

  private async createAppTab(job: Job, windowId: number, active: boolean): Promise<void> {
    const pinned = job.state.settings.pinAppTab ? { pinned: true, index: 0 } : {};
    await this.api.createTab({ url: this.appUrl, active, windowId, ...pinned });
    if (!job.session.pinnedWindows.includes(windowId)) job.session.pinnedWindows.push(windowId);
  }

  /**
   * Every window gets its pinned app tab once; if the user closes it, it stays closed. A second pinned one is closed:
   * Chrome can restore the old app tab after a new one was already made for its window.
   */
  private async ensureAppTabs(job: Job, raw: ChromeTab[]): Promise<void> {
    if (!job.state.settings.pinAppTab) return;
    const { pinnedWindows } = job.session;
    for (const windowId of new Set(raw.map((t) => t.windowId))) {
      const pinned = raw.filter((t) => t.windowId === windowId && t.pinned && this.isAppTab(t));
      const kept = pinned.find((t) => t.active) ?? pinned[0];
      for (const extra of pinned) {
        if (extra === kept) continue;
        try {
          await this.api.closeTab(extra.id);
        } catch (e) {
          if (!/no tab with id/i.test(String(e))) this.fail(job, "An extra Orchestab tab couldn't be closed", e);
        }
      }
      if (pinnedWindows.includes(windowId)) continue;
      const existing = raw.find((t) => t.windowId === windowId && this.isAppTab(t));
      try {
        if (!existing) {
          await this.createAppTab(job, windowId, false);
          continue;
        }
        if (!existing.pinned) {
          await this.api.updateTab(existing.id, { pinned: true });
          await this.api.moveTab(existing.id, 0);
        }
        pinnedWindows.push(windowId);
      } catch (e) {
        this.fail(job, "The app tab couldn't be opened", e);
      }
    }
  }
}
