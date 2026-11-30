import { Pencil, SquareArrowOutUpRight, X } from 'lucide-react';
import { memo, type MouseEvent } from 'react';
import { sameValue } from '../../core/commands/board';
import type { Id, Link, View } from '../../core/types';
import { menuPoint, useMenu } from '../ContextMenu';
import { useIsDragged } from '../dnd/dragStore';
import { Favicon } from '../Favicon';
import { hostname, tabTitle } from '../names';
import { useDispatch } from '../useHost';

interface Props { link: Link; widgetId: Id; layout: View['layout']; size: View['size']; edit: (id: Id) => void }

function Tile({ link, widgetId, layout, size, edit }: Props) {
  const dispatch = useDispatch();
  const openMenu = useMenu();
  const dragged = useIsDragged('link', link.id);
  const title = tabTitle(link);
  const open = () => dispatch({ type: 'openUrl', url: link.url }); // always a new tab, also when it is open already
  const remove = () => dispatch({ type: 'deleteLink', widgetId, linkId: link.id });
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation(); // the panel has a menu of its own
    openMenu({
      label: title, at: menuPoint(e), opener: e.currentTarget,
      items: [
        { label: 'Open', icon: SquareArrowOutUpRight, onSelect: open },
        { label: 'Edit', icon: Pencil, onSelect: () => edit(link.id) },
        'separator',
        { label: 'Remove', icon: X, onSelect: remove },
      ],
    });
  };
  return (
    <li className="tile" data-dragged={dragged || undefined}>
      <button
        className="tile-main" data-link-id={link.id} title={`${title}\n${link.url}`} onClick={open} onContextMenu={onContextMenu}
        onAuxClick={(e) => { if (e.button === 1) open(); }}
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} // no autoscroll
      >
        {layout !== 'text' && <Favicon url={link.url} title={link.title} large={size === 'L' || layout === 'grid'} />}
        <span className={layout === 'icon' ? 'visually-hidden' : 'tile-title'}>{title}</span>
        {layout === 'list' && size === 'L' && title !== hostname(link.url)
          && <span className="tile-host" data-host={hostname(link.url)} aria-hidden="true" />}
      </button>
      {layout !== 'icon' && (
        <button className="tile-close" tabIndex={-1} aria-label={`Remove ${title}`} title="Remove" onClick={remove}><X size={12} /></button>
      )}
    </li>
  );
}

/** Compared by value, like the tiles of tabs. */
export const LinkTile = memo(Tile, sameValue);
