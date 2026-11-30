import { createContext, useCallback, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MenuList, type MenuItem } from './MenuList';

export interface Menu {
  label: string;
  items: MenuItem[];
  /** A point, or the element to hang below. */
  at: { x: number; y: number } | HTMLElement;
  /** What gets the focus back. */
  opener: HTMLElement;
  onClose?: () => void;
}

const MenuContext = createContext<(menu: Menu) => void>(() => {});

/** Opens a menu in place of any other. The function stays the same between renders. */
export const useMenu = () => useContext(MenuContext);

/** Where a context menu goes: at the pointer, or below the element when the keyboard asked for it. */
export function menuPoint(e: MouseEvent<HTMLElement>): Menu['at'] {
  return e.clientX === 0 && e.clientY === 0 ? e.currentTarget : { x: e.clientX, y: e.clientY };
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<{ menu: Menu; key: number } | null>(null);
  const count = useRef(0);
  const show = useCallback((menu: Menu) => setOpen({ menu, key: ++count.current }), []);
  const hide = useCallback(() => setOpen(null), []);
  return (
    <MenuContext value={show}>
      {children}
      {open && <OpenMenu key={open.key} menu={open.menu} hide={hide} />}
    </MenuContext>
  );
}

interface MenuButtonProps { className: string; label: string; title: string; menu: string; items: () => MenuItem[]; children: ReactNode }

/** A button that hangs a menu below itself. */
export function MenuButton({ className, label, title, menu, items, children }: MenuButtonProps) {
  const openMenu = useMenu();
  const [open, setOpen] = useState(false);
  return (
    <button
      className={className} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open}
      onClick={(e) => {
        setOpen(true);
        openMenu({ label: menu, items: items(), at: e.currentTarget, opener: e.currentTarget, onClose: () => setOpen(false) });
      }}
    >
      {children}
    </button>
  );
}

function OpenMenu({ menu, hide }: { menu: Menu; hide: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (e: Event) => { if (!root.current!.contains(e.target as Node)) hide(); };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', hide);
    document.addEventListener('scroll', hide); // only the page itself: scrolling inside a menu does not bubble
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', hide);
      document.removeEventListener('scroll', hide);
    };
  }, [hide]);
  useEffect(() => menu.onClose, [menu]);
  const close = () => {
    hide();
    if (menu.opener.isConnected) menu.opener.focus({ preventScroll: true });
  };
  return createPortal(
    <div ref={root} onContextMenu={(e) => e.preventDefault()}>
      <MenuList label={menu.label} items={menu.items} at={menu.at} focusFirst={1} close={close} />
    </div>,
    document.body,
  );
}
