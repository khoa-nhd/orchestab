import { Archive, Coffee, FolderInput, LayoutList, Moon, Palette, Pencil, Trash2 } from 'lucide-react';
import type { Command, Group } from '../core/types';
import type { Host } from '../host/Host';
import type { MenuItem } from './MenuList';
import { GROUP_COLORS } from './names';
import type { Ui } from './useUi';
import { viewItems } from './ViewMenu';

export function colorItems(group: Group, dispatch: (c: Command) => void): MenuItem[] {
  return GROUP_COLORS.map((color) => ({
    label: color[0]!.toUpperCase() + color.slice(1), dot: color, radio: true, checked: group.color === color,
    onSelect: () => dispatch({ type: 'updateGroup', id: group.id, patch: { color } }),
  }));
}

export function groupItems(host: Host, group: Group, dispatch: (c: Command) => void, ui: Ui): MenuItem[] {
  const state = host.getState();
  const { id, tabIds, neverSleep } = group;
  const normal = group.kind === 'normal';
  const others = state.workspaceOrder.filter((w) => w !== group.workspaceId).map((w) => state.workspaces[w]!);
  const sleepable = tabIds.filter((t) => state.tabs[t]?.status === 'open' && !state.tabs[t].active);
  return [
    ...(normal ? [
      { label: 'Rename', icon: Pencil, onSelect: () => ui.setRenamingGroupId(id) },
      { label: 'Color', icon: Palette, submenu: colorItems(group, dispatch) },
    ] : []),
    { label: 'View', icon: LayoutList, submenu: viewItems(group.view, (view) => dispatch({ type: 'updateGroup', id, patch: { view } })) },
    ...(host.capabilities.sleep ? [
      'separator' as const,
      {
        label: 'Never sleep', icon: Coffee, checked: neverSleep,
        onSelect: () => dispatch({ type: 'updateGroup', id, patch: { neverSleep: !neverSleep } }),
      },
      { label: 'Sleep all', icon: Moon, disabled: sleepable.length === 0, onSelect: () => dispatch({ type: 'sleepTabs', tabIds: sleepable }) },
    ] : []),
    'separator',
    ...(normal && others.length > 0 ? [{
      label: 'Move to workspace', icon: FolderInput,
      submenu: others.map((w): MenuItem => ({
        label: w.name, onSelect: () => dispatch({ type: 'moveGroupToWorkspace', id, workspaceId: w.id }),
      })),
    }] : []),
    {
      label: 'Move to Inactive', icon: Archive, disabled: tabIds.length === 0,
      onSelect: () => dispatch(normal ? { type: 'stashGroup', id } : { type: 'stashTabs', tabIds }),
    },
    ...(normal ? [
      'separator' as const,
      { label: 'Delete group', icon: Trash2, danger: true, onSelect: () => ui.requestDelete({ kind: 'group', id }) },
    ] : []),
  ];
}
