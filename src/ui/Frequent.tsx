import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Id } from '../core/types';
import { Board } from './Board';
import { boxOf, useDragStore, useDropTarget } from './dnd/dragStore';
import { useAppState } from './useHost';
import { useUi } from './useUi';
import { AddWidget } from './widgets/AddWidget';
import { ImportBookmarks } from './widgets/ImportBookmarks';

const SLIDE = 220; // a little longer than the animation
const MARK = 6; // from the edges to the mark of a drop
const TEXT_FIELD = 'input:not([type="checkbox"], [type="file"]), textarea, select, [contenteditable]';

/** The F key opens and closes Frequent, where it is not meant for something else. */
function useShortcut(): void {
  const { frequentOpen, setFrequentOpen, paletteOpen } = useUi();
  const drag = useDragStore();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'f' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (e.defaultPrevented || e.repeat || e.isComposing || drag.item || paletteOpen) return;
      if ((e.target as Element).closest?.(TEXT_FIELD) || document.querySelector('[role="menu"], [role="dialog"]')) return;
      e.preventDefault();
      setFrequentOpen(!frequentOpen);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [frequentOpen, setFrequentOpen, paletteOpen, drag]);
}

/** The widgets of a workspace, above its tabs. It has its full height when it is open: the page scrolls, not this. */
export function Frequent({ workspaceId }: { workspaceId: Id }) {
  const { frequentOpen: open } = useUi();
  const empty = useAppState().workspaces[workspaceId]!.boards.frequent.every((column) => column.length === 0);
  const region = useRef<HTMLDivElement | null>(null);
  const [filled, setFilled] = useState(open); // also while it slides away
  if (open && !filled) setFilled(true);
  useShortcut();

  const dropTarget = useDropTarget((_point, item) => {
    const body = region.current!.querySelector('.frequent-body');
    if (item.kind !== 'tabs' || !body) return null;
    const { left, top, width, height } = boxOf(body); // as wide as the window: the mark stays inside of it
    const box = { left: left + MARK, top: top + MARK, width: width - 2 * MARK, height: height - 2 * MARK };
    return { target: { kind: 'frequent' }, mark: { kind: 'box', box } };
  });
  const ref = useCallback((element: HTMLDivElement | null) => {
    region.current = element;
    const forget = dropTarget(element);
    return () => {
      region.current = null;
      if (forget) forget();
    };
  }, [dropTarget]);

  const first = useRef(true);
  useLayoutEffect(() => {
    const element = region.current!;
    if (first.current) {
      first.current = false;
      element.dataset.settled = '';
      return undefined;
    }
    delete element.dataset.settled;
    if (open && window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' }); // it would open out of sight
    if (!open && element.contains(document.activeElement)) document.querySelector<HTMLElement>('[data-frequent-toggle]')?.focus();
    const timer = setTimeout(() => {
      element.dataset.settled = '';
      if (!open) setFilled(false);
    }, SLIDE);
    return () => clearTimeout(timer);
  }, [open]);

  return (
    <div ref={ref} id="frequent" className="frequent" role="region" aria-label="Frequent" data-open={open || undefined} inert={!open}>
      <div className="frequent-slide">
        {(open || filled) && (
          <div className="frequent-body">
            <div className="frequent-bar">
              {empty && <p className="frequent-empty">Keep links, notes and to-dos here.</p>}
              <AddWidget board="frequent" workspaceId={workspaceId} />
              <ImportBookmarks workspaceId={workspaceId} />
            </div>
            <Board key={workspaceId} board="frequent" workspaceId={workspaceId} />
          </div>
        )}
      </div>
    </div>
  );
}
