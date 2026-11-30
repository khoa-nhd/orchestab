import { useSyncExternalStore } from 'react';
import type { AppState, BoardName, Id, PanelRef } from '../core/types';
import { displayColumns, visibleColumns } from './columns';
import { useDropTarget } from './dnd/dragStore';
import { boardTarget } from './dnd/places';
import { GroupPanel } from './GroupPanel';
import { useAppState, useHost } from './useHost';

function onResize(listener: () => void): () => void {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

function useVisibleColumns(columns: number): number {
  return useSyncExternalStore(onResize, () => visibleColumns(columns));
}

/** Widgets of the other kinds are drawn here too once they exist. */
function renderPanel(state: AppState, panel: PanelRef) {
  const group = panel.kind === 'group' && state.groups[panel.id];
  if (!group) return null;
  return (
    <GroupPanel
      key={group.id} group={group} tabs={group.tabIds.map((id) => state.tabs[id]!)}
      exemptDomains={state.settings.neverSleepDomains}
    />
  );
}

export function Board({ board, workspaceId }: { board: BoardName; workspaceId: Id }) {
  const state = useAppState();
  const columns = state.workspaces[workspaceId]?.boards[board] ?? [];
  const visible = useVisibleColumns(columns.length);
  const dropTarget = useDropTarget(boardTarget(useHost().getState));
  return (
    <div ref={dropTarget} className="board" data-board={board}>
      {displayColumns(columns, visible).map((panels, n) => (
        <div key={n} className="board-column" data-column={n}>
          {panels.map((panel) => renderPanel(state, panel))}
        </div>
      ))}
    </div>
  );
}
