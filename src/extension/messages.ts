import type { Command, Ctx } from '../core/types';
import type { Engine } from './engine';

/** chrome.runtime.MessageSender, as far as it is used. */
export interface Sender { id?: string; url?: string; tab?: { id?: number; windowId: number } }

const COMMANDS: Record<Command['type'], true> = {
  createWorkspace: true, renameWorkspace: true, selectWorkspace: true, reorderWorkspaces: true, deleteWorkspace: true,
  createGroup: true, updateGroup: true, moveGroupToWorkspace: true, deleteGroup: true, movePanel: true, setAllCollapsed: true,
  moveTabs: true, moveTabsToWorkspace: true, setNeverSleep: true, openTab: true, openUrl: true, closeTabs: true, sleepTabs: true,
  stashTabs: true, stashGroup: true, stashWorkspace: true, restoreInactive: true, deleteInactive: true, undo: true,
  createWidget: true, updateWidget: true, deleteWidget: true, addLinks: true, pinTabs: true, moveLink: true, deleteLink: true,
  importBookmarks: true, updateSettings: true, replaceState: true,
};

function isCommand(x: unknown): x is Command {
  return typeof x === 'object' && x !== null && 'type' in x && typeof x.type === 'string' && Object.hasOwn(COMMANDS, x.type);
}

/** The mode of one of our own pages; undefined for any other page, content scripts included. */
function ownPage(sender: Sender, origin: string): 'app' | 'newtab' | undefined {
  const page = sender.url?.split(/[?#]/)[0];
  if (page === `${origin}/app.html`) return 'app';
  return page === `${origin}/newtab.html` ? 'newtab' : undefined;
}

/** Content scripts may only set the dirty flag of their own tab; commands come from our own pages. Else undefined. */
export function handleMessage(
  engine: Engine, message: unknown, sender: Sender, self: { id: string; origin: string },
): Promise<unknown> | undefined {
  if (sender.id !== self.id || typeof message !== 'object' || message === null) return undefined;
  const m = message as Record<string, unknown>;
  const tabId = sender.tab?.id;
  if (m.type === 'dirty') {
    return typeof m.value === 'boolean' && tabId !== undefined ? engine.setDirty(tabId, m.value) : undefined;
  }
  const mode = ownPage(sender, self.origin);
  if (m.type === 'undoImport' && mode !== undefined) return engine.undoImport();
  if (m.type !== 'dispatch' || mode === undefined || !isCommand(m.command)) return undefined;
  const from: Ctx['sender'] = tabId === undefined ? undefined : { chromeTabId: tabId, windowId: sender.tab!.windowId, mode };
  return engine.dispatch(m.command, from);
}
