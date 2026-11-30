import { Ellipsis, Pencil, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Widget } from '../../core/types';
import { MenuButton, menuPoint, useMenu } from '../ContextMenu';
import type { MenuItem } from '../MenuList';
import { PanelFrame } from '../PanelFrame';
import { useDispatch } from '../useHost';
import { useUi } from '../useUi';

interface Props {
  widget: Widget;
  aside?: ReactNode;
  /** Buttons before the one of the menu. */
  actions?: ReactNode;
  /** In the menu, after "Rename". */
  items?: MenuItem[];
  children: ReactNode;
}

/** What all widgets have: a name, a menu, and being collapsed. */
export function WidgetFrame({ widget, aside, actions, items = [], children }: Props) {
  const { id, kind, title, collapsed } = widget;
  const dispatch = useDispatch();
  const ui = useUi();
  const openMenu = useMenu();
  const [renaming, setRenaming] = useState(false);
  const menuItems = (): MenuItem[] => [
    { label: 'Rename', icon: Pencil, onSelect: () => setRenaming(true) },
    ...items,
    'separator',
    { label: 'Delete', icon: Trash2, danger: true, onSelect: () => ui.requestDelete({ kind: 'widget', id }) },
  ];
  return (
    <PanelFrame
      panel={{ kind, id }} title={title} collapsed={collapsed} aside={aside}
      onToggle={() => dispatch({ type: 'updateWidget', id, patch: { collapsed: !collapsed } })}
      rename={{
        label: 'Widget name', value: title, active: renaming, start: () => setRenaming(true), stop: () => setRenaming(false),
        submit: (text) => {
          const name = text.trim();
          if (name && name !== title) dispatch({ type: 'updateWidget', id, patch: { title: name } });
        },
      }}
      actions={(
        <>
          {actions}
          <MenuButton className="icon-button" label={`Options of ${title}`} title="Options" menu={title} items={menuItems}>
            <Ellipsis size={14} />
          </MenuButton>
        </>
      )}
      onContextMenu={(e) => {
        if ((e.target as Element).closest('input, textarea')) return; // the browser's own menu: paste
        e.preventDefault();
        const button = e.currentTarget.querySelector<HTMLElement>('[aria-haspopup="menu"]:last-child');
        openMenu({ label: title, items: menuItems(), at: menuPoint(e), opener: button ?? e.currentTarget });
      }}
    >
      {children}
    </PanelFrame>
  );
}
