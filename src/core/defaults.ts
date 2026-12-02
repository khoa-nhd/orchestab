import type { AppState, Ctx, View } from './types';
import { SETTING_DEFAULTS } from './schema';

export const DEFAULT_VIEW: View = { layout: 'list', size: 'M' };

export function createInitialState(ctx: Ctx): AppState {
  const workspaceId = ctx.newId();
  const ungroupedId = ctx.newId();
  const columns = 4;
  const emptyBoard = () => Array.from({ length: columns }, () => []);
  return {
    version: 1,
    workspaces: {
      [workspaceId]: {
        id: workspaceId,
        name: 'Main',
        ungroupedId,
        boards: { tabs: [[{ kind: 'group', id: ungroupedId }], [], [], []], frequent: emptyBoard() },
        inactiveTabIds: [],
      },
    },
    workspaceOrder: [workspaceId],
    activeWorkspaceId: workspaceId,
    groups: {
      [ungroupedId]: {
        id: ungroupedId, workspaceId, kind: 'ungrouped', title: 'Ungrouped', color: 'grey',
        tabIds: [], collapsed: false, view: { ...DEFAULT_VIEW }, neverSleep: false,
      },
    },
    tabs: {},
    widgets: {},
    undo: [],
    settings: {
      sleepEnabled: true, sleepAfterMinutes: 30, inactiveEnabled: true, inactiveAfterDays: 7,
      neverSleepDomains: [], syncChromeGroups: true, pinAppTab: true, overrideNewTab: true,
      theme: 'system', accent: '#7c8cff', wallpaper: { kind: 'none' }, columns, clock: '24h',
      ...SETTING_DEFAULTS,
    },
  };
}
