import { useSyncExternalStore } from 'react';
import type { AppState, BoardName, Id, PanelRef } from '../core/types';
import { displayColumns, visibleColumns } from './columns';
import { useDropTarget } from './dnd/dragStore';
import { boardTarget } from './dnd/places';
import { GroupPanel } from './GroupPanel';
import { useAppState, useHost } from './useHost';
import { LinksWidget } from './widgets/LinksWidget';
import { NoteWidget } from './widgets/NoteWidget';
import { TodoWidget } from './widgets/TodoWidget';

function onResize(listener: () => void): () => void {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

function useVisibleColumns(columns: number): number {
  return useSyncExternalStore(onResize, () => visibleColumns(columns));
}

function renderPanel(state: AppState, panel: PanelRef, welcome: boolean) {
  const widget = panel.kind === 'group' ? undefined : state.widgets[panel.id];
  switch (widget?.kind) {
    case 'links': return <LinksWidget key={widget.id} widget={widget} />;
    case 'note': return <NoteWidget key={widget.id} widget={widget} />;
    case 'todo': return <TodoWidget key={widget.id} widget={widget} />;
    default: break;
  }
  const group = panel.kind === 'group' && state.groups[panel.id];
  if (!group) return null;
  return (
    <GroupPanel
      key={group.id} group={group} tabs={group.tabIds.map((id) => state.tabs[id]!)}
      exemptDomains={state.settings.neverSleepDomains} welcome={welcome && group.kind === 'ungrouped'}
    />
  );
}

export function Board({ board, workspaceId }: { board: BoardName; workspaceId: Id }) {
  const state = useAppState();
  const columns = state.workspaces[workspaceId]?.boards[board] ?? [];
  const visible = useVisibleColumns(columns.length);
  const host = useHost();
  const dropTarget = useDropTarget(boardTarget(host.getState));
  // The web version, before anything is in the workspace: what can be done there.
  const welcome = !host.capabilities.liveTabs && board === 'tabs'
    && !Object.values(state.groups).some((g) => g.workspaceId === workspaceId && g.tabIds.length > 0);
  return (
    <div ref={dropTarget} className="board" data-board={board}>
      {displayColumns(columns, visible).map((panels, n) => (
        <div key={n} className="board-column" data-column={n}>
          {panels.map((panel) => renderPanel(state, panel, welcome))}
        </div>
      ))}
    </div>
  );
}
