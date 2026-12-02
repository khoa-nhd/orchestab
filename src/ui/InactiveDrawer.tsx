import { Archive, ArchiveRestore, ChevronRight, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { memo, useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { sameValue } from '../core/commands/board';
import type { AppState, GroupColor, Id, Tab, Workspace } from '../core/types';
import { menuPoint, useMenu } from './ContextMenu';
import { boxOf, useDragged, useDragStore, useDropTarget, useIsDragged } from './dnd/dragStore';
import { Favicon } from './Favicon';
import { groupTitle, hostname, tabTitle } from './names';
import { useAppState, useDispatch } from './useHost';
import { useUi } from './useUi';

const MARK = 4; // from the edges of the bar to the mark of a drop
const SHOWN = 0.6; // of the window, at most, when it opens

interface Section { id: Id; title: string; color: GroupColor; tabs: Tab[] }

/** The entries by the group they go back to, the newest first. */
function sectionsOf(state: AppState, workspace: Workspace): Section[] {
  const sections = new Map<Id, Section>();
  for (const tab of workspace.inactiveTabIds.map((id) => state.tabs[id]!)) {
    const { origin } = tab;
    const gone = origin && origin.kind !== 'ungrouped' ? origin : undefined;
    const group = state.groups[origin?.groupId ?? tab.groupId] ?? (gone ? undefined : state.groups[workspace.ungroupedId]!);
    const id = group?.id ?? gone!.groupId;
    const { title, color } = group ?? gone!;
    const section = sections.get(id) ?? { id, title: groupTitle({ title }), color, tabs: [] };
    section.tabs.push(tab);
    sections.set(id, section);
  }
  return [...sections.values()];
}

/** The closed tabs a workspace keeps, below its board. Its bar stays at the bottom of the window. */
export function InactiveDrawer({ workspaceId }: { workspaceId: Id }) {
  const state = useAppState();
  const dispatch = useDispatch();
  const ui = useUi();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const bar = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const dropTarget = useDropTarget((_point, item) => {
    if (item.kind !== 'tabs') return null;
    const { left, top, width, height } = boxOf(bar.current!); // as wide as the window: the mark stays inside of it
    return { target: { kind: 'inactive' }, mark: { kind: 'box', box: { left: left + MARK, top: top + MARK, width: width - 2 * MARK, height: height - 2 * MARK } } };
  });
  const workspace = state.workspaces[workspaceId]!;
  const all = workspace.inactiveTabIds;

  // It opens below the window otherwise.
  useLayoutEffect(() => {
    if (!open) return;
    const { top, height } = body.current!.getBoundingClientRect();
    const down = top - (window.innerHeight - Math.min(height, window.innerHeight * SHOWN));
    if (down > 0) window.scrollBy({ top: down, behavior: 'instant' });
  }, [open]);

  /** An entry is about to go: the focus moves to the next one, else the one before, else the toggle. */
  const leave = useCallback((id: Id) => {
    const all = [...body.current!.querySelectorAll<HTMLElement>('[data-inactive-id]')];
    const at = all.findIndex((e) => e.dataset.inactiveId === id);
    (all[at + 1] ?? all[at - 1] ?? toggle.current!).focus({ preventScroll: true });
  }, []);
  const restore = (tabIds: Id[], andOpen: boolean) => {
    toggle.current!.focus(); // the button goes away with what it restores
    void dispatch({ type: 'restoreInactive', tabIds, open: andOpen });
  };
  return (
    <section ref={dropTarget} className="drawer" aria-label="Inactive">
      <div ref={bar} className="drawer-bar" data-testid="inactive-zone">
        <button
          ref={toggle} className="drawer-toggle" data-inactive-toggle="" aria-expanded={open} aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight size={14} aria-hidden="true" /><span>Inactive</span><span className="panel-count">{all.length}</span>
        </button>
        <DropHint />
        <span className="spacer" />
        {open && all.length > 0 && (
          <>
            <button className="button quiet" onClick={() => restore(all, false)}>Restore all</button>
            <button className="button quiet danger" onClick={() => ui.requestDelete({ kind: 'inactive', ids: all })}>Delete all</button>
          </>
        )}
      </div>
      <div ref={body} id={bodyId} className="drawer-body" hidden={!open}>
        {open && all.length === 0 && <p className="drawer-empty">Tabs that move to Inactive are closed and kept here.</p>}
        {open && sectionsOf(state, workspace).map(({ id, title, color, tabs }) => {
          const tabIds = tabs.map((t) => t.id);
          return (
            <section key={id} className="drawer-section" data-color={color}>
              <header className="drawer-header">
                <span className="dot" data-color={color} />
                <h3 className="panel-title" title={title}>{title}</h3>
                <span className="panel-count">{tabs.length}</span>
                <button className="button quiet" aria-label={`Restore ${title}`} onClick={() => restore(tabIds, false)}>Restore</button>
                <button className="button quiet" aria-label={`Restore and open ${title}`} onClick={() => restore(tabIds, true)}>Restore and open</button>
                <button className="button quiet" aria-label={`Delete ${title}`} onClick={() => ui.requestDelete({ kind: 'inactive', ids: tabIds })}>
                  Delete
                </button>
              </header>
              <ul className="tiles drawer-entries" data-layout="list" data-size="M">
                {tabs.map((tab) => <Entry key={tab.id} tab={tab} requestDelete={ui.requestDelete} leave={leave} />)}
              </ul>
            </section>
          );
        })}
      </div>
    </section>
  );
}

/** On its own, so that a drag renders nothing else here. */
function DropHint() {
  return useDragged()?.kind === 'tabs' ? (
    <span className="drawer-hint"><Archive size={14} aria-hidden="true" />Move to Inactive</span>
  ) : null;
}

interface EntryProps { tab: Tab; requestDelete: ReturnType<typeof useUi>['requestDelete']; leave: (id: Id) => void }

function EntryTile({ tab, requestDelete, leave }: EntryProps) {
  const dispatch = useDispatch();
  const openMenu = useMenu();
  const drag = useDragStore();
  const dragged = useIsDragged('tab', tab.id);
  const { id } = tab;
  const title = tabTitle(tab);
  const host = hostname(tab.url);
  const open = () => {
    leave(id);
    void dispatch({ type: 'openTab', tabId: id });
  };
  const restore = () => {
    leave(id);
    void dispatch({ type: 'restoreInactive', tabIds: [id], open: false });
  };
  const remove = () => requestDelete({ kind: 'inactive', ids: [id] });
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Delete' && !e.repeat && !drag.item) remove(); };
  return (
    <li className="tile" data-dragged={dragged || undefined}>
      <button
        className="tile-main" data-inactive-id={id} title={`${title}\n${tab.url}`} onClick={open} onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({
            label: title, at: menuPoint(e), opener: e.currentTarget,
            items: [
              { label: 'Open', icon: SquareArrowOutUpRight, onSelect: open },
              { label: 'Restore', icon: ArchiveRestore, onSelect: restore },
              'separator',
              { label: 'Delete', icon: Trash2, danger: true, onSelect: remove },
            ],
          });
        }}
      >
        <Favicon url={tab.url} title={tab.title} large={false} />
        <span className="tile-title">{title}</span>
        {title !== host && <span className="entry-host">{host}</span>}
      </button>
      <button className="tile-close entry-restore" tabIndex={-1} aria-label={`Restore ${title}`} title="Restore" onClick={restore}>
        <ArchiveRestore size={12} />
      </button>
      <button className="tile-close" tabIndex={-1} aria-label={`Delete ${title}`} title="Delete" onClick={remove}><Trash2 size={12} /></button>
    </li>
  );
}

/** Compared by value, like the tiles. */
const Entry = memo(EntryTile, (a, b) => a.requestDelete === b.requestDelete && a.leave === b.leave && sameValue(a.tab, b.tab));
