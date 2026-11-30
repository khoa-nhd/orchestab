import { useSyncExternalStore } from 'react';
import type { AppState, BoardName, Id, PanelRef } from '../core/types';
import { GroupPanel } from './GroupPanel';
import { useAppState } from './useHost';

const MIN_COLUMN = 260;

function onResize(listener: () => void): () => void {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

/** How many of the columns fit; column i is then shown in column i % n. */
function useVisibleColumns(columns: number): number {
  return useSyncExternalStore(onResize, () => Math.max(1, Math.min(columns, Math.floor(window.innerWidth / MIN_COLUMN))));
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
  return (
    <div className="board" data-board={board}>
      {Array.from({ length: visible }, (_, n) => (
        <div key={n} className="board-column" data-column={n}>
          {columns.filter((_, i) => i % visible === n).flat().map((panel) => renderPanel(state, panel))}
        </div>
      ))}
    </div>
  );
}
