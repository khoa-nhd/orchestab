import { ChevronsDownUp, ChevronsUpDown, FolderPlus, Search, Settings, Star } from 'lucide-react';
import { allCollapsed } from '../core/commands/board';
import { Clock } from './Clock';
import { placeOn, useDropTarget } from './dnd/dragStore';
import { RecentlyClosed } from './RecentlyClosed';
import { useAppState, useDispatch } from './useHost';
import { useUi } from './useUi';
import { AddWidget } from './widgets/AddWidget';
import { WorkspaceTabs } from './WorkspaceTabs';

export function TopBar() {
  const state = useAppState();
  const dispatch = useDispatch();
  const ui = useUi();
  const frequent = useDropTarget((_point, item, hit) => (
    item.kind === 'tabs' ? placeOn({ kind: 'frequent' }, hit.closest('button')!) : null
  ));
  const { activeWorkspaceId: workspaceId, settings: { clock } } = state;
  const collapsed = allCollapsed(state, workspaceId);
  const collapse = collapsed ? 'Expand all' : 'Collapse all';
  return (
    <header className="topbar">
      <h1 className="wordmark">Orchestab</h1>
      <WorkspaceTabs />
      <button
        className="search-button" data-search="" aria-label="Search" aria-haspopup="dialog" aria-expanded={ui.paletteOpen}
        onClick={() => ui.setPaletteOpen(!ui.paletteOpen)}
      >
        <Search size={14} /><span>Search</span>
      </button>
      <button
        ref={frequent} className="button quiet" aria-label="Frequent" title="Frequent (F)" aria-keyshortcuts="F"
        aria-expanded={ui.frequentOpen} aria-controls="frequent" data-frequent-toggle=""
        onClick={() => ui.setFrequentOpen(!ui.frequentOpen)}
      >
        <Star size={14} /><span>Frequent</span>
      </button>
      <AddWidget board="tabs" workspaceId={workspaceId} />
      <div className="topbar-tools">
        <button className="icon-button" aria-label="New group" title="New group" onClick={() => ui.createGroup(workspaceId)}>
          <FolderPlus size={16} />
        </button>
        <button
          className="icon-button" aria-label={collapse} title={collapse}
          onClick={() => dispatch({ type: 'setAllCollapsed', workspaceId, board: 'tabs', collapsed: !collapsed })}
        >
          {collapsed ? <ChevronsUpDown size={16} /> : <ChevronsDownUp size={16} />}
        </button>
        <RecentlyClosed />
        <button
          className="icon-button" aria-label="Settings" title="Settings" aria-haspopup="dialog" aria-expanded={ui.settingsOpen}
          onClick={() => ui.setSettingsOpen(!ui.settingsOpen)}
        >
          <Settings size={16} />
        </button>
      </div>
      {clock !== 'off' && <Clock format={clock} />}
    </header>
  );
}
