import { AppWindow, Coffee, Moon, Volume2, X, type LucideIcon } from 'lucide-react';
import { memo, type KeyboardEvent, type MouseEvent } from 'react';
import { sameValue } from '../core/commands/board';
import type { Tab, View } from '../core/types';
import type { Host } from '../host/Host';
import { menuPoint, useMenu } from './ContextMenu';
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

/** The tile after this one, else the one before: where the focus goes when this one is closed. */
function neighbour(tile: HTMLElement): HTMLElement | null | undefined {
  const li = tile.closest('li');
  return (li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector<HTMLElement>('[data-tab-id]');
}

function Tile({ tab, exemptDomain, layout, size, createGroup }: Props) {
  const host = useHost();
  const dispatch = useDispatch();
  const openMenu = useMenu();
  const title = tabTitle(tab);
  const isCurrent = tab.active && tab.windowId !== undefined && tab.windowId === host.currentWindowId;
  const icons = marks(tab, exemptDomain, host);
  const close = () => dispatch({ type: 'closeTabs', tabIds: [tab.id] });

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Delete' || e.repeat) return; // held down, it would go through the whole panel
    neighbour(e.currentTarget)?.focus();
    close();
  };
  const onAuxClick = (e: MouseEvent) => { if (e.button === 1) close(); };
  const onMouseDown = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); }; // no autoscroll
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation(); // the panel has a menu of its own
    openMenu({ label: title, items: tileItems(host, tab, dispatch, createGroup), at: menuPoint(e), opener: e.currentTarget });
  };

  return (
    <li className="tile" data-sleeping={tab.status === 'asleep' || tab.status === 'ghost' || undefined}>
      <button
        className="tile-main" data-tab-id={tab.id} data-status={tab.status} title={`${title}\n${tab.url}`}
        aria-current={isCurrent || undefined}
        onClick={() => dispatch({ type: 'openTab', tabId: tab.id })}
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
