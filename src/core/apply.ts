import { movePanel, sameValue, setAllCollapsed } from './commands/board';
import { createGroup, deleteGroup, moveGroupToWorkspace, updateGroup } from './commands/groups';
import {
  closeTabs, deleteInactive, openTab, openUrl, restoreInactive, sleepTabs, stashGroup, stashTabs, stashWorkspace, undo,
} from './commands/lifecycle';
import { updateSettings } from './commands/settings';
import { moveTabs, moveTabsToWorkspace, setNeverSleep } from './commands/tabs';
import {
  addLinks, createWidget, deleteLink, deleteWidget, importBookmarks, moveLink, pinTabs, updateWidget,
} from './commands/widgets';
import { createWorkspace, deleteWorkspace, renameWorkspace, reorderWorkspaces, selectWorkspace } from './commands/workspaces';
import type { AppState, Command, Ctx, Effect, Result } from './types';

/** Mutates a draft copy, collects effects and reports whether the state changed. */
function mutate(state: AppState, command: Command, ctx: Ctx, effects: Effect[]): boolean {
  const s = state;
  switch (command.type) {
    case 'createWorkspace': return createWorkspace(s, command, ctx);
    case 'renameWorkspace': return renameWorkspace(s, command);
    case 'selectWorkspace': return selectWorkspace(s, command);
    case 'reorderWorkspaces': return reorderWorkspaces(s, command);
    case 'createGroup': return createGroup(s, command, ctx);
    case 'updateGroup': return updateGroup(s, command);
    case 'moveGroupToWorkspace': return moveGroupToWorkspace(s, command);
    case 'movePanel': return movePanel(s, command);
    case 'setAllCollapsed': return setAllCollapsed(s, command);
    case 'moveTabs': return moveTabs(s, command);
    case 'moveTabsToWorkspace': return moveTabsToWorkspace(s, command);
    case 'setNeverSleep': return setNeverSleep(s, command);
    case 'createWidget': return createWidget(s, command, ctx);
    case 'updateWidget': return updateWidget(s, command);
    case 'deleteWidget': return deleteWidget(s, command);
    case 'addLinks': return addLinks(s, command, ctx, effects);
    case 'pinTabs': return pinTabs(s, command, ctx);
    case 'moveLink': return moveLink(s, command);
    case 'deleteLink': return deleteLink(s, command);
    case 'importBookmarks': return importBookmarks(s, command, ctx);
    case 'updateSettings': return updateSettings(s, command);
    case 'deleteWorkspace': return deleteWorkspace(s, command, ctx, effects);
    case 'deleteGroup': return deleteGroup(s, command, ctx, effects);
    case 'openTab': return openTab(s, command, ctx, effects);
    case 'openUrl': return openUrl(s, command, ctx, effects);
    case 'closeTabs': return closeTabs(s, command, ctx, effects);
    case 'sleepTabs': return sleepTabs(s, command, effects);
    case 'stashTabs': return stashTabs(s, command, effects);
    case 'stashGroup': return stashGroup(s, command, effects);
    case 'stashWorkspace': return stashWorkspace(s, command, effects);
    case 'restoreInactive': return restoreInactive(s, command, ctx, effects);
    case 'deleteInactive': return deleteInactive(s, command);
    case 'undo': return undo(s, command, ctx, effects);
    case 'replaceState': return false; // handled in apply()
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

/** Whether a command was taken in. One that sets what is set already was. */
export function wasTakenIn(before: AppState, after: AppState, command: Command): boolean {
  if (command.type !== 'updateWidget') return after !== before;
  const widget = after.widgets[command.id] as Record<string, unknown> | undefined;
  return widget !== undefined && Object.entries(command.patch).every(([key, value]) => sameValue(widget[key], value));
}

/** Pure: never mutates `state`. A no-op returns the identical state object. */
export function apply(state: AppState, command: Command, ctx: Ctx): Result {
  if (command.type === 'replaceState') return { state: command.state, effects: [] };
  const draft = structuredClone(state);
  const effects: Effect[] = [];
  return { state: mutate(draft, command, ctx, effects) ? draft : state, effects };
}
