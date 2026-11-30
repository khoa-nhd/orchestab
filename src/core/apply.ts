import { movePanel, setAllCollapsed } from './commands/board';
import { createGroup, moveGroupToWorkspace, updateGroup } from './commands/groups';
import { updateSettings } from './commands/settings';
import { moveTabs, moveTabsToWorkspace, setNeverSleep } from './commands/tabs';
import {
  addLinks, createWidget, deleteLink, deleteWidget, importBookmarks, moveLink, pinTabs, updateWidget,
} from './commands/widgets';
import { createWorkspace, renameWorkspace, reorderWorkspaces, selectWorkspace } from './commands/workspaces';
import type { AppState, Command, Ctx, Result } from './types';

/** Mutates a draft copy and reports whether anything changed. */
function mutate(state: AppState, command: Command, ctx: Ctx): boolean {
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
    case 'addLinks': return addLinks(s, command, ctx);
    case 'pinTabs': return pinTabs(s, command, ctx);
    case 'moveLink': return moveLink(s, command);
    case 'deleteLink': return deleteLink(s, command);
    case 'importBookmarks': return importBookmarks(s, command, ctx);
    case 'updateSettings': return updateSettings(s, command);
    // Task 3 owns these; until then they change nothing.
    case 'deleteWorkspace': case 'deleteGroup': case 'openTab': case 'openUrl': case 'closeTabs': case 'sleepTabs':
    case 'stashTabs': case 'stashGroup': case 'stashWorkspace': case 'restoreInactive': case 'deleteInactive':
    case 'undo':
      return false;
    case 'replaceState': return false; // handled in apply()
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

/** Pure: never mutates `state`. A no-op returns the identical state object. */
export function apply(state: AppState, command: Command, ctx: Ctx): Result {
  if (command.type === 'replaceState') return { state: command.state, effects: [] };
  const draft = structuredClone(state);
  return { state: mutate(draft, command, ctx) ? draft : state, effects: [] };
}
