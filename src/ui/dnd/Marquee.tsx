import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { headerHeight } from '../headerHeight';
import type { Point } from './insertion';
import { useSelectionStore } from './useSelection';

const DISTANCE = 6;
const EDGE = 48; // from the edges of the window: there it scrolls
const GAIN = 20; // px a second for each px into the edge
const MAX_SPEED = 900; // px a second
const MAX_FRAME = 50; // ms: after a pause it does not jump
const NOT_FROM = '.tile, .panel-header, .search-field, button, input, textarea, select, a, label, [contenteditable]';

interface Sweep { start: Point; at: Point; adds: boolean; before: string[] } // start: in the document, at: in the window

/** The main area: pressing on empty space clears the selection, and dragging from there selects what is touched. */
export function Marquee({ children }: { children: ReactNode }) {
  const selection = useSelectionStore();
  const [sweep, setSweep] = useState<Sweep | null>(null); // once it is a drag
  const frame = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!sweep) return undefined;
    const { start, adds, before } = sweep;
    let { at } = sweep;
    let request = 0;
    const update = () => {
      const x = at.x + window.scrollX;
      const y = at.y + window.scrollY;
      const [left, right] = [Math.min(x, start.x), Math.max(x, start.x)];
      const [top, bottom] = [Math.min(y, start.y), Math.max(y, start.y)];
      Object.assign(frame.current!.style, {
        left: `${left - window.scrollX}px`, top: `${top - window.scrollY}px`, width: `${right - left}px`, height: `${bottom - top}px`,
      });
      const touched = [...main.current!.querySelectorAll<HTMLElement>('[data-tab-id]')].flatMap((tile) => {
        const box = tile.getBoundingClientRect();
        const apart = box.left + window.scrollX > right || box.right + window.scrollX < left
          || box.top + window.scrollY > bottom || box.bottom + window.scrollY < top;
        return apart ? [] : [tile.dataset.tabId!];
      });
      selection.sweep(adds ? [...new Set([...before, ...touched])] : touched);
    };
    const top = headerHeight() + EDGE;
    let last: number | undefined; // the time of the frame before
    let rest = 0; // the part of a pixel that has not been scrolled yet
    const scroll = (now: number) => {
      const over = at.y < top ? at.y - top : Math.max(0, at.y - window.innerHeight + EDGE);
      const speed = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, over * GAIN));
      rest = speed === 0 ? 0 : rest + (speed * Math.min(now - (last ?? now), MAX_FRAME)) / 1000;
      last = now;
      const whole = Math.trunc(rest);
      rest -= whole;
      if (whole !== 0) window.scrollBy({ top: whole, behavior: 'instant' });
      request = requestAnimationFrame(scroll);
    };
    const listening = new AbortController();
    const { signal } = listening;
    window.addEventListener('pointermove', (e) => {
      at = { x: e.clientX, y: e.clientY };
      update();
    }, { signal });
    window.addEventListener('scroll', update, { signal });
    window.addEventListener('pointerup', () => {
      setSweep(null);
      const first = main.current!.querySelector<HTMLElement>('[data-selected] [data-tab-id]');
      first?.focus({ preventScroll: true }); // for Delete
    }, { signal });
    window.addEventListener('pointercancel', () => setSweep(null), { signal });
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      selection.set(before);
      setSweep(null);
    }, { signal, capture: true });
    update();
    request = requestAnimationFrame(scroll);
    return () => {
      listening.abort();
      cancelAnimationFrame(request);
    };
  }, [sweep, selection]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest(NOT_FROM)) return;
    const { clientX, clientY, ctrlKey, pointerId } = e;
    const start = { x: clientX + window.scrollX, y: clientY + window.scrollY };
    const listening = new AbortController();
    const { signal } = listening;
    window.addEventListener('pointermove', (move) => {
      if (Math.hypot(move.clientX - clientX, move.clientY - clientY) <= DISTANCE) return;
      listening.abort();
      main.current?.setPointerCapture?.(pointerId); // also outside of the window
      setSweep({ start, at: { x: move.clientX, y: move.clientY }, adds: ctrlKey, before: [...selection.ids] });
    }, { signal });
    window.addEventListener('pointerup', () => {
      listening.abort();
      if (!ctrlKey) selection.clear();
    }, { signal });
    window.addEventListener('pointercancel', () => listening.abort(), { signal });
  };

  return (
    <main ref={main} onPointerDown={onPointerDown}>
      {children}
      {sweep && <div ref={frame} className="marquee" />}
    </main>
  );
}
