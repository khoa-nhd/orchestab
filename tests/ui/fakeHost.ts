import { vi } from 'vitest';
import type { Remote } from '../../src/core/suggest';
import { apply, wasTakenIn } from '../../src/core/apply';
import { createInitialState, DEFAULT_VIEW } from '../../src/core/defaults';
import type { AppState, BoardName, Command, Group, Id, Link, Tab, Widget } from '../../src/core/types';
import type { Host } from '../../src/host/Host';

let n = 0;
const ctx = () => ({ now: 1000, newId: () => `new${++n}` });

export interface FakeHost extends Host {
  sent: Command[];
  /** Replaces the state as a write by the engine does: every object in it is a new one. */
  change(edit: (state: AppState) => void): void;
  /** What the next dispatches answer. */
  answer: string[];
  /** Delivers a notice from the background. */
  notify(message: string): void;
  faviconUrl: ReturnType<typeof vi.fn<(url: string, size: number) => string>>;
  /** Resolves empty lists unless a test overrides it. */
  suggest: ReturnType<typeof vi.fn<(query: string, options: { google: boolean; signal: AbortSignal }) => Promise<Remote>>>;
  /** What an import replaced, as the engine keeps it; null once undone. */
  beforeImport: AppState | null;
}

/** Records the commands and applies them. */
export function fakeHost(initial: AppState): FakeHost {
  let state = structuredClone(initial);
  const listeners = new Set<() => void>();
  const noticeListeners = new Set<(message: string) => void>();
  const undoableListeners = new Set<(undoable: boolean) => void>();
  const keep = (previous: AppState | null) => {
    host.beforeImport = previous;
    for (const listener of [...undoableListeners]) listener(previous !== null);
  };
  const write = (next: AppState) => {
    state = structuredClone(next);
    for (const listener of [...listeners]) listener();
  };
  const host: FakeHost = {
    mode: 'app',
    ready: Promise.resolve(),
    currentWindowId: 1,
    sent: [],
    answer: [],
    beforeImport: null,
    onImportUndoable: (listener) => {
      undoableListeners.add(listener);
      listener(host.beforeImport !== null);
      return () => { undoableListeners.delete(listener); };
    },
    undoImport: async () => {
      if (!host.beforeImport) return { notices: ['There is no import to undo'], refused: true };
      write(host.beforeImport);
      keep(null);
      return { notices: [] };
    },
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onNotice: (listener) => {
      noticeListeners.add(listener);
      return () => { noticeListeners.delete(listener); };
    },
    dispatch: async (command) => {
      host.sent.push(command);
      const before = state;
      const result = apply(state, command, ctx());
      if (command.type === 'replaceState') keep(before);
      if (result.state !== state) write(result.state);
      return wasTakenIn(before, result.state, command) ? { notices: host.answer } : { notices: host.answer, refused: true };
    },
    suggest: vi.fn(async () => ({ pages: [], searches: [], google: [] })),
    faviconUrl: vi.fn((url: string, size: number) => `icon:${size}:${url}`),
    change: (edit) => {
      const next = structuredClone(state);
      edit(next);
      write(next);
    },
    notify: (message) => { for (const listener of noticeListeners) listener(message); },
  };
  return host;
}

/** "Main" (w1) with an empty Ungrouped group (u1); no clock, so no timers. */
export function baseState(): AppState {
  const ids = ['w1', 'u1'];
  const state = createInitialState({ now: 0, newId: () => ids.shift()! });
  state.settings.clock = 'off';
  return state;
}

export function addWorkspace(state: AppState, id: Id, name: string): void {
  const columns = state.settings.columns;
  const board = () => Array.from({ length: columns }, () => [] as AppState['workspaces'][string]['boards']['tabs'][number]);
  const tabs = board();
  tabs[0] = [{ kind: 'group', id: `${id}-u` }];
  state.workspaces[id] = { id, name, ungroupedId: `${id}-u`, boards: { tabs, frequent: board() }, inactiveTabIds: [] };
  state.workspaceOrder.push(id);
  state.groups[`${id}-u`] = { ...state.groups.u1!, id: `${id}-u`, workspaceId: id, tabIds: [], view: { ...DEFAULT_VIEW } };
}

export function addGroup(state: AppState, id: Id, patch: Partial<Group> = {}, column = 1): Group {
  const group: Group = {
    id, workspaceId: 'w1', kind: 'normal', title: id, color: 'blue', tabIds: [], collapsed: false,
    view: { ...DEFAULT_VIEW }, neverSleep: false, ...patch,
  };
  state.groups[id] = group;
  state.workspaces[group.workspaceId]!.boards.tabs[column]!.push({ kind: 'group', id });
  return group;
}

export function addTab(state: AppState, groupId: Id, id: Id, patch: Partial<Tab> = {}): Tab {
  const tab: Tab = {
    id, groupId, url: `https://${id}.example.com/`, title: `Title ${id}`, status: 'open', chromeTabId: ++n, windowId: 1,
    active: false, pinned: false, audible: false, dirty: false, neverSleep: false, lastActiveAt: 0, ...patch,
  };
  state.tabs[id] = tab;
  state.groups[groupId]!.tabIds.push(id);
  return tab;
}

function addWidget<T extends Widget>(state: AppState, widget: T, board: BoardName, column: number): T {
  state.widgets[widget.id] = widget;
  state.workspaces[widget.workspaceId]!.boards[board][column]!.push({ kind: widget.kind, id: widget.id });
  return widget;
}
type Where = { workspaceId?: Id; board?: BoardName; column?: number; title?: string };
const base = (id: Id, { workspaceId = 'w1', title = id }: Where) => ({ id, workspaceId, title, collapsed: false });

export const link = (id: Id): Link => ({ id, url: `https://${id}.example.com/`, title: `Link ${id}` });

/** Each link has the id, the address and the title of its name. */
export const addLinks = (state: AppState, id: Id, links: Id[], at: Where = {}) => addWidget(
  state, { ...base(id, at), kind: 'links' as const, links: links.map(link), view: { ...DEFAULT_VIEW } }, 'frequent', at.column ?? 0,
);
export const addNote = (state: AppState, id: Id, text: string, at: Where = {}) => addWidget(
  state, { ...base(id, at), kind: 'note' as const, text }, at.board ?? 'frequent', at.column ?? 0,
);
/** Done items are written with an "x " in front. */
export const addTodo = (state: AppState, id: Id, items: string[], at: Where = {}) => addWidget(
  state,
  { ...base(id, at), kind: 'todo' as const, items: items.map((t, i) => ({ id: `${id}-${i}`, text: t.replace(/^x /, ''), done: t.startsWith('x ') })) },
  at.board ?? 'frequent', at.column ?? 0,
);
