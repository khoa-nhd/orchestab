import { Archive, Coffee, FolderInput, Moon, Pin, Plus, SquareArrowOutUpRight, X } from 'lucide-react';
import type { AppState, Command, Tab } from '../core/types';
import type { Host } from '../host/Host';
import type { MenuItem } from './MenuList';
import { groupTitle } from './names';
import type { Ui } from './useUi';

/** The groups and workspaces a tab can go to. */
function destinations(state: AppState, tab: Tab, dispatch: (c: Command) => void, createGroup: Ui['createGroup']): MenuItem[] {
  const workspaceId = state.groups[tab.groupId]!.workspaceId;
  const tabIds = [tab.id];
  const groups = state.workspaces[workspaceId]!.boards.tabs.flat()
    .flatMap((p) => (p.kind === 'group' && p.id !== tab.groupId ? [state.groups[p.id]!] : []));
  const others = state.workspaceOrder.filter((id) => id !== workspaceId).map((id) => state.workspaces[id]!);
  return [
    ...groups.map((g): MenuItem => ({
      label: groupTitle(g), dot: g.color,
      onSelect: () => dispatch({ type: 'moveTabs', tabIds, groupId: g.id, index: g.tabIds.length }),
    })),
    { label: 'New group', icon: Plus, onSelect: () => createGroup(workspaceId, tabIds) },
    ...(others.length > 0 ? ['separator' as const] : []),
    ...others.map((w): MenuItem => ({
      label: w.name, onSelect: () => dispatch({ type: 'moveTabsToWorkspace', tabIds, workspaceId: w.id }),
    })),
  ];
}

export function tileItems(host: Host, tab: Tab, dispatch: (c: Command) => void, createGroup: Ui['createGroup']): MenuItem[] {
  const state = host.getState();
  const { sleep, liveTabs } = host.capabilities;
  const tabIds = [tab.id];
  return [
    { label: 'Open', icon: SquareArrowOutUpRight, onSelect: () => dispatch({ type: 'openTab', tabId: tab.id }) },
    ...(sleep && liveTabs && tab.status === 'open'
      ? [{ label: 'Sleep', icon: Moon, onSelect: () => dispatch({ type: 'sleepTabs', tabIds }) }] : []),
    ...(sleep ? [{
      label: 'Never sleep', icon: Coffee, checked: tab.neverSleep,
      onSelect: () => dispatch({ type: 'setNeverSleep', tabIds, value: !tab.neverSleep }),
    }] : []),
    'separator',
    {
      label: 'Pin to Frequent', icon: Pin,
      onSelect: () => dispatch({ type: 'pinTabs', tabIds, workspaceId: state.groups[tab.groupId]!.workspaceId }),
    },
    { label: 'Move to', icon: FolderInput, submenu: destinations(state, tab, dispatch, createGroup) },
    { label: 'Move to Inactive', icon: Archive, onSelect: () => dispatch({ type: 'stashTabs', tabIds }) },
    'separator',
    { label: 'Close', icon: X, onSelect: () => dispatch({ type: 'closeTabs', tabIds }) },
  ];
}
