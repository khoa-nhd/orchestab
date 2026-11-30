import { AppWindow, Coffee, Moon, Volume2, X, type LucideIcon } from 'lucide-react';
import { memo, type KeyboardEvent, type MouseEvent } from 'react';
import { sameValue } from '../core/commands/board';
import type { Id, Tab, View } from '../core/types';
import type { Host } from '../host/Host';
import { menuPoint, useMenu } from './ContextMenu';
import { useDragStore, useIsDragged } from './dnd/dragStore';
import { useIsSelected, useSelectionStore } from './dnd/useSelection';
import { Favicon } from './Favicon';
import { hostname, tabTitle } from './names';
import { tileItems } from './tileMenu';
import { useDispatch, useHost } from './useHost';
import type { Ui } from './useUi';

interface Props {
  tab: Tab;
  /** Through its site: the tab's own switch is in the tab. */
  exemptDomain: boolean;
  layout: View['layout']; size: View['size']; createGroup: Ui['createGroup'];
}

function marks(tab: Tab, exemptDomain: boolean, host: Host): { icon: LucideIcon; label: string }[] {
  const { currentWindowId, capabilities } = host;
  const elsewhere = capabilities.liveTabs && currentWindowId !== undefined && tab.windowId !== undefined && tab.windowId !== currentWindowId;
  return [
    ...(tab.audible && capabilities.liveTabs ? [{ icon: Volume2, label: 'Playing audio' }] : []),
    ...((tab.neverSleep || exemptDomain) && capabilities.sleep ? [{ icon: Coffee, label: 'Never sleeps' }] : []),
    ...(elsewhere ? [{ icon: AppWindow, label: 'In another window' }] : []),
    ...(tab.status === 'asleep' || tab.status === 'ghost' ? [{ icon: Moon, label: 'Sleeping' }] : []),
  ];
}

/** Where the focus goes when these are closed: the tile after this one, else the one before; of its panel, else of any. */
function neighbour(tile: HTMLElement, closed: Id[]): HTMLElement | undefined {
  for (const root of [tile.closest('ul')!, document]) {
    const all = [...root.querySelectorAll<HTMLElement>('[data-tab-id]')];
    const stays = (other: HTMLElement) => !closed.includes(other.dataset.tabId!);
    const at = all.indexOf(tile);
    const next = all.slice(at + 1).find(stays) ?? all.slice(0, at).findLast(stays);
    if (next || closed.length === 1) return next;
  }
  return undefined;
}

function Tile({ tab, exemptDomain, layout, size, createGroup }: Props) {
  const host = useHost();
  const dispatch = useDispatch();
  const openMenu = useMenu();
  const selection = useSelectionStore();
  const drag = useDragStore();
  const selected = useIsSelected(tab.id);
  const dragged = useIsDragged('tab', tab.id);
  const title = tabTitle(tab);
  const isCurrent = tab.active && tab.windowId !== undefined && tab.windowId === host.currentWindowId;
  const icons = marks(tab, exemptDomain, host);
  const close = () => dispatch({ type: 'closeTabs', tabIds: [tab.id] });

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Delete' || e.repeat || drag.item) return; // held down, it would go through the whole panel
    const tabIds = selection.with(tab.id);
    neighbour(e.currentTarget, tabIds)?.focus();
    dispatch({ type: 'closeTabs', tabIds });
  };
  const onAuxClick = (e: MouseEvent) => { if (e.button === 1) close(); };
  const onMouseDown = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); }; // no autoscroll
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation(); // the panel has a menu of its own
    const { tabs } = host.getState();
    const chosen = selection.with(tab.id).map((id) => tabs[id]!);
    const label = chosen.length > 1 ? `${chosen.length} tabs` : title;
    openMenu({ label, items: tileItems(host, chosen, dispatch, createGroup), at: menuPoint(e), opener: e.currentTarget });
  };

  return (
    <li
      className="tile" data-sleeping={tab.status === 'asleep' || tab.status === 'ghost' || undefined}
      data-selected={selected || undefined} data-dragged={dragged || undefined}
    >
      <button
        className="tile-main" data-tab-id={tab.id} data-status={tab.status} title={`${title}\n${tab.url}`}
        aria-current={isCurrent || undefined} aria-pressed={selected || undefined} aria-describedby="drag-help"
        onClick={(e) => { if (!selection.click(tab.id, e)) dispatch({ type: 'openTab', tabId: tab.id }); }}
        onKeyDown={onKeyDown} onAuxClick={onAuxClick} onMouseDown={onMouseDown} onContextMenu={onContextMenu}
      >
        {layout !== 'text' && <Favicon url={tab.url} title={tab.title} large={size === 'L' || layout === 'grid'} />}
        <span className={layout === 'icon' ? 'visually-hidden' : 'tile-title'}>{title}</span>
        {layout === 'list' && size === 'L' && title !== hostname(tab.url)
          && <span className="tile-host" data-host={hostname(tab.url)} aria-hidden="true" />}
        {icons.length > 0 && (
          <span className="tile-marks">
            {icons.map(({ icon: Icon, label }) => (
              <span key={label} className="tile-mark" role="img" aria-label={label}><Icon size={12} aria-hidden="true" /></span>
            ))}
          </span>
        )}
      </button>
      {layout !== 'icon' && (
        <button className="tile-close" tabIndex={-1} aria-label={`Close ${title}`} title="Close" onClick={close}><X size={12} /></button>
      )}
    </li>
  );
}

/** Compared by value: the state is parsed anew on every change, and most tabs did not change. */
export const TabTile = memo(Tile, (a, b) => (
  a.exemptDomain === b.exemptDomain && a.layout === b.layout && a.size === b.size && a.createGroup === b.createGroup && sameValue(a.tab, b.tab)
));
