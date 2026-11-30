import { Archive, Coffee, FolderInput, Moon, Pin, Plus, SquareArrowOutUpRight, X } from 'lucide-react';
import type { AppState, Command, Tab } from '../core/types';
import type { Host } from '../host/Host';
import type { MenuItem } from './MenuList';
import { groupTitle } from './names';
import type { Ui } from './useUi';

/** The groups and workspaces the tabs can go to. */
function destinations(state: AppState, tabs: Tab[], dispatch: (c: Command) => void, createGroup: Ui['createGroup']): MenuItem[] {
  const workspaceId = state.groups[tabs[0]!.groupId]!.workspaceId;
  const tabIds = tabs.map((t) => t.id);
  const groups = state.workspaces[workspaceId]!.boards.tabs.flat()
    .flatMap((p) => (p.kind === 'group' && tabs.some((t) => t.groupId !== p.id) ? [state.groups[p.id]!] : []));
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

/** For one tab, or for several that act as one. */
export function tileItems(host: Host, tabs: Tab[], dispatch: (c: Command) => void, createGroup: Ui['createGroup']): MenuItem[] {
  const state = host.getState();
  const { sleep, liveTabs } = host.capabilities;
  const tabIds = tabs.map((t) => t.id);
  const single = tabs.length === 1 ? tabs[0]! : undefined;
  const sleepable = tabs.filter((t) => t.status === 'open' && (single || !t.active)).map((t) => t.id);
  const neverSleep = tabs.every((t) => t.neverSleep);
  const what = (n = tabs.length) => (single ? '' : n === 1 ? ' 1 tab' : ` ${n} tabs`);
  return [
    ...(single ? [{ label: 'Open', icon: SquareArrowOutUpRight, onSelect: () => dispatch({ type: 'openTab', tabId: single.id }) }] : []),
    ...(sleep && liveTabs && sleepable.length > 0 ? [{
      label: `Sleep${what(sleepable.length)}`, icon: Moon, onSelect: () => dispatch({ type: 'sleepTabs', tabIds: sleepable }),
    }] : []),
    ...(sleep ? [{
      label: 'Never sleep', icon: Coffee, checked: neverSleep,
      onSelect: () => dispatch({ type: 'setNeverSleep', tabIds, value: !neverSleep }),
    }] : []),
    'separator',
    {
      label: `Pin${what()} to Frequent`, icon: Pin,
      onSelect: () => dispatch({ type: 'pinTabs', tabIds, workspaceId: state.groups[tabs[0]!.groupId]!.workspaceId }),
    },
    { label: `Move${what()} to`, icon: FolderInput, submenu: destinations(state, tabs, dispatch, createGroup) },
    { label: `Move${what()} to Inactive`, icon: Archive, onSelect: () => dispatch({ type: 'stashTabs', tabIds }) },
    'separator',
    { label: `Close${what()}`, icon: X, onSelect: () => dispatch({ type: 'closeTabs', tabIds }) },
  ];
}
