import { useCallback } from 'react';
import { allCollapsed } from '../../core/commands/board';
import { resolveInput, type SearchResult } from '../../core/search';
import { useDispatch, useHost, useStashWorkspace } from '../useHost';
import { useUi } from '../useUi';

/**
 * Does what a result stands for: its command, or what the page itself does. A Google suggestion or a past search opens
 * as typed text would: an address opens, other text is searched for.
 */
export function useRunResult(): (result: SearchResult) => void {
  const host = useHost();
  const dispatch = useDispatch();
  const stashWorkspace = useStashWorkspace();
  const ui = useUi();
  return useCallback(({ kind, title, command }: SearchResult) => {
    if (kind === 'suggestion' || kind === 'pastSearch') {
      void dispatch({ type: 'openUrl', url: resolveInput(title) });
      return;
    }
    if (command.type === 'stashWorkspace') {
      void stashWorkspace(command.id);
      return;
    }
    if (command.type !== 'ui') {
      void dispatch(command);
      return;
    }
    const state = host.getState();
    const workspaceId = state.activeWorkspaceId;
    switch (command.action) {
      case 'settings': return ui.setSettingsOpen(true);
      case 'frequent': return ui.setFrequentOpen(!ui.frequentOpen);
      case 'newGroup': return ui.createGroup(workspaceId);
      case 'newWorkspace': return ui.setAddingWorkspace(true);
      case 'collapseAll':
        void dispatch({ type: 'setAllCollapsed', workspaceId, board: 'tabs', collapsed: !allCollapsed(state, workspaceId) });
    }
  }, [host, dispatch, stashWorkspace, ui]);
}
