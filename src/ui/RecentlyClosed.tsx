import { AppWindow, Folder, History, LayoutDashboard } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Id } from '../core/types';
import { useAppState, useDispatch } from './useHost';

const ICONS = { tabs: AppWindow, group: Folder, workspace: LayoutDashboard };
const MINUTE = 60_000;

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / MINUTE);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/** The button of the top bar and what hangs below it: everything that can be undone. */
export function RecentlyClosed() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e: Event) => { if (!root.current!.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  return (
    <div
      ref={root} className="recently-closed"
      onBlur={(e) => { if (e.relatedTarget && !root.current!.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.preventDefault();
        setOpen(false);
        button.current!.focus();
      }}
    >
      <button
        ref={button} className="icon-button" aria-label="Recently closed" title="Recently closed" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => setOpen(!open)}
      >
        <History size={16} />
      </button>
      {open && <Popover />}
    </div>
  );
}

function Popover() {
  const { undo } = useAppState();
  const dispatch = useDispatch();
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => popover.current!.focus(), []);

  const restore = (entryId: Id, row: Element) => {
    // Its row is about to go: the focus stays in the list.
    ((row.nextElementSibling ?? row.previousElementSibling)?.querySelector('button') ?? popover.current!).focus();
    void dispatch({ type: 'undo', entryId });
  };
  return (
    <div ref={popover} className="popover" role="dialog" aria-label="Recently closed" tabIndex={-1}>
      <p className="popover-title">Recently closed</p>
      {undo.length === 0 ? <p className="popover-empty">Nothing closed yet.</p> : (
        <ul className="closed-list">
          {undo.map(({ id, kind, label, at }) => {
            const Icon = ICONS[kind];
            return (
              <li key={id} className="closed-entry">
                <Icon size={14} aria-hidden="true" />
                <span className="closed-text">
                  <span className="closed-label" title={label}>{label}</span>
                  <span className="closed-time">{ago(at)}</span>
                </span>
                <button className="button" aria-label={`Restore: ${label}`} onClick={(e) => restore(id, e.currentTarget.closest('li')!)}>
                  Restore
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
