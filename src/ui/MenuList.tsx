import { Check, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent } from 'react';
import type { GroupColor } from '../core/types';

interface Action {
  label: string;
  icon?: ComponentType<{ size?: number }>;
  dot?: GroupColor;
  /** Set: the item is a switch, or one of a set of alternatives. */
  checked?: boolean; radio?: boolean;
  danger?: boolean; disabled?: boolean;
  onSelect?: () => void;
  submenu?: MenuItem[];
}
export type MenuItem = Action | 'separator';

const MARGIN = 8; // to the edges of the window
const HOVER_DELAY = 150; // crossing other items on the way into an open submenu keeps it open

interface Props {
  label: string;
  items: MenuItem[];
  at: { x: number; y: number } | HTMLElement;
  /** The element is a menu item: go beside it, not below. */
  beside?: boolean;
  /** Each new number above 0 focuses the first item. */
  focusFirst: number;
  close: () => void; // the whole menu
  leave?: () => void; // this submenu
  onPointerEnter?: () => void;
}

function place(menu: HTMLElement, at: Props['at'], beside: boolean): void {
  const { width, height } = menu.getBoundingClientRect();
  let x: number;
  let y: number;
  if (at instanceof HTMLElement) {
    const r = at.getBoundingClientRect();
    x = beside ? r.right + 2 : r.left;
    y = beside ? r.top - 5 : r.bottom + 4;
    if (beside && x + width > window.innerWidth - MARGIN) x = r.left - width - 2;
    if (!beside && y + height > window.innerHeight - MARGIN) y = Math.min(y, r.top - height - 4);
  } else {
    ({ x, y } = at);
  }
  menu.style.left = `${Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN))}px`;
  menu.style.top = `${Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN))}px`;
}

export function MenuList({ label, items, at, beside = false, focusFirst, close, leave, onPointerEnter }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<{ index: number; focusFirst: number } | null>(null);
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  const buttons = () => [...menu.current!.querySelectorAll<HTMLButtonElement>(':scope > .menu-item')];

  useLayoutEffect(() => place(menu.current!, at, beside), [at, beside]);
  useLayoutEffect(() => { if (focusFirst > 0) buttons()[0]?.focus({ preventScroll: true }); }, [focusFirst]);
  useEffect(() => () => clearTimeout(hover.current), []);
  // A submenu that goes away with the focus in it hands it to its item.
  useLayoutEffect(() => {
    const element = menu.current!;
    return () => { if (beside && at instanceof HTMLElement && element.contains(document.activeElement)) at.focus(); };
  }, [at, beside]);

  const openSub = (index: number) => {
    clearTimeout(hover.current);
    setSub((s) => ({ index, focusFirst: s?.index === index ? s.focusFirst + 1 : 1 }));
  };
  const onEnter = (index: number, hasSub: boolean, button: HTMLButtonElement) => {
    clearTimeout(hover.current);
    if (sub?.index === index) return;
    button.focus({ preventScroll: true });
    const follow = () => setSub(hasSub ? { index, focusFirst: 0 } : null);
    if (sub) hover.current = setTimeout(follow, HOVER_DELAY);
    else if (hasSub) follow();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const all = buttons();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => all[(i + all.length) % all.length]?.focus();
    switch (e.key) {
      case 'ArrowDown': focus(at + 1); break;
      case 'ArrowUp': focus(at - 1); break;
      case 'Home': focus(0); break;
      case 'End': focus(-1); break;
      case 'ArrowRight': {
        const index = Number(all[at]?.dataset.index);
        const entry = items[index];
        if (!entry || entry === 'separator' || !entry.submenu) return;
        openSub(index);
        break;
      }
      case 'ArrowLeft': leave?.(); break;
      case 'Escape': case 'Tab': close(); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation(); // a submenu is inside its menu
  };

  return (
    <div
      ref={menu} className="menu" role="menu" aria-label={label} onKeyDown={onKeyDown}
      onPointerEnter={onPointerEnter}
    >
      {items.map((entry, index) => {
        if (entry === 'separator') return <div key={index} className="menu-separator" role="separator" />;
        const { icon: Icon, submenu } = entry;
        const role = entry.checked === undefined ? 'menuitem' : entry.radio ? 'menuitemradio' : 'menuitemcheckbox';
        const isOpen = sub?.index === index && submenu !== undefined;
        return [
          <button
            key={index} className="menu-item" role={role} tabIndex={-1} data-index={index} data-danger={entry.danger || undefined}
            aria-checked={entry.checked} aria-disabled={entry.disabled || undefined}
            aria-haspopup={submenu ? 'menu' : undefined} aria-expanded={submenu ? isOpen : undefined}
            onPointerEnter={(e) => onEnter(index, submenu !== undefined, e.currentTarget)}
            onClick={() => {
              if (entry.disabled) return;
              if (submenu) return openSub(index);
              close();
              entry.onSelect?.();
            }}
          >
            <span className="menu-icon">
              {entry.dot ? <span className="dot" data-color={entry.dot} /> : Icon ? <Icon size={14} /> : null}
            </span>
            <span className="menu-label">{entry.label}</span>
            {entry.checked && <Check className="menu-check" size={14} />}
            {submenu && <ChevronRight className="menu-check" size={14} />}
          </button>,
          isOpen && (
            <MenuList
              key={`${index}-sub`} label={entry.label} items={submenu} beside focusFirst={sub.focusFirst} close={close}
              at={menu.current!.querySelector<HTMLElement>(`:scope > [data-index="${index}"]`)!}
              leave={() => setSub(null)} onPointerEnter={() => clearTimeout(hover.current)}
            />
          ),
        ];
      })}
    </div>
  );
}
