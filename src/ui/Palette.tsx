import { Search } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { SearchResult } from '../core/search';
import { useDragStore } from './dnd/dragStore';
import { ResultRow } from './search/ResultRow';
import { useRunResult } from './search/useRunResult';
import { useSearchBox } from './search/useSearchBox';
import { isOverlayOpen } from './shortcuts';
import { useAppState } from './useHost';
import { useUi } from './useUi';

const LIMIT = 50;
const HEADINGS: Partial<Record<SearchResult['kind'], string>> = { tab: 'Recent', command: 'Commands' }; // without a query

/** Ctrl+K and what it opens: a field that finds everything. */
export function Palette() {
  const { paletteOpen, setPaletteOpen, paletteQuery, openPalette } = useUi();
  const drag = useDragStore();
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      e.preventDefault(); // Chrome's own would leave the page
      if (e.repeat || drag.item || (!paletteOpen && isOverlayOpen())) return;
      // From the start-page field, its text comes along; the field lets go, so its list does not come back after.
      const field = (e.target as Element).closest?.<HTMLInputElement>('[data-search-field]');
      const typed = field?.dataset.searchField ?? '';
      if (!paletteOpen && typed.trim() !== '') {
        field!.blur();
        openPalette(typed);
        return;
      }
      setPaletteOpen(!paletteOpen);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, setPaletteOpen, openPalette, drag]);
  return paletteOpen ? <OpenPalette initialQuery={paletteQuery} close={() => setPaletteOpen(false)} /> : null;
}

function OpenPalette({ initialQuery, close }: { initialQuery: string; close: () => void }) {
  const state = useAppState();
  const runResult = useRunResult();
  const list = useRef<HTMLUListElement>(null);
  const run = (result: SearchResult) => {
    close();
    runResult(result);
  };
  const { query, results, at, inputProps, optionProps, listId } = useSearchBox({ limit: LIMIT, initialQuery, onRun: run, onEscape: close });
  const input = inputProps.ref;

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    input.current!.focus();
    return () => {
      // What it was opened from may have closed meanwhile.
      const back = opener?.isConnected ? opener : document.querySelector<HTMLElement>('[data-search]');
      back?.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    list.current!.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [at, query]);

  return createPortal(
    <div className="backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div
        className="palette" role="dialog" aria-modal="true" aria-label="Search"
        onKeyDown={(e) => { if (e.key === 'Tab') e.preventDefault(); }} // the focus stays
        onMouseDown={(e) => { if (e.target !== input.current) e.preventDefault(); }}
      >
        <div className="palette-field">
          <Search size={16} aria-hidden="true" />
          <input
            {...inputProps} className="search-input"
            aria-label="Search" placeholder="Search tabs, history and the web"
          />
        </div>
        <ul ref={list} id={listId} className="palette-list" role="listbox" aria-label="Results">
          {results.map((result, index) => {
            const heading = query.trim() === '' && result.kind !== results[index - 1]?.kind && HEADINGS[result.kind];
            return (
              <Fragment key={result.id}>
                {heading && <li className="palette-heading" role="presentation">{heading}</li>}
                <ResultRow result={result} state={state} {...optionProps(index)} />
              </Fragment>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
