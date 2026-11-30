import { vi } from 'vitest';
import { apply } from '../../src/core/apply';
import { createInitialState, DEFAULT_VIEW } from '../../src/core/defaults';
import type { AppState, Command, Group, Id, Tab } from '../../src/core/types';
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
}

/** Records the commands and applies them. */
export function fakeHost(initial: AppState): FakeHost {
  let state = structuredClone(initial);
  const listeners = new Set<() => void>();
  const noticeListeners = new Set<(message: string) => void>();
  const write = (next: AppState) => {
    state = structuredClone(next);
    for (const listener of [...listeners]) listener();
  };
  const host: FakeHost = {
    capabilities: { sleep: true, liveTabs: true, chromeGroups: true, newTabOverride: true },
    mode: 'app',
    ready: Promise.resolve(),
    currentWindowId: 1,
    sent: [],
    answer: [],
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
      const result = apply(state, command, ctx());
      if (result.state !== state) write(result.state);
      return { notices: host.answer };
    },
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
