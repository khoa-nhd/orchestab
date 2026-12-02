import { Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import type { SearchResult } from '../../core/search';
import { useDragStore } from '../dnd/dragStore';
import { isOverlayOpen, isTyping } from '../shortcuts';
import { useAppState } from '../useHost';
import { ResultRow } from './ResultRow';
import { useRunResult } from './useRunResult';
import { useSearchBox } from './useSearchBox';

const LIMIT = 8; // open tabs found strongly are at most 3: the web row is always among them

/**
 * The field under the top bar: what is typed is searched as in the palette, in a list below it. Clearing it starts a
 * new one, since the text belongs to useSearchBox; `focus` says whether the new one takes the focus.
 */
export function SearchField() {
  const [round, setRound] = useState({ n: 0, focus: false });
  return <Field key={round.n} focus={round.focus} clear={(focus) => setRound(({ n }) => ({ n: n + 1, focus }))} />;
}

function Field({ focus, clear }: { focus: boolean; clear: (focus: boolean) => void }) {
  const state = useAppState();
  const runResult = useRunResult();
  const drag = useDragStore();
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false); // Escape or a click beside it; typing undoes it
  const run = (result: SearchResult) => {
    clear(false);
    runResult(result);
  };
  const { query, results, inputProps, optionProps, listId, dropCompletion } = useSearchBox({
    limit: LIMIT, onRun: run, onEscape: () => (open ? setDismissed(true) : query !== '' && clear(true)),
  });
  const input = inputProps.ref;
  const open = focused && !dismissed && query.trim() !== '';

  useLayoutEffect(() => { if (focus) input.current!.focus(); }, []);

  // "/" where it types nothing else.
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.defaultPrevented || e.repeat || drag.item || isTyping(e) || isOverlayOpen()) return;
      e.preventDefault();
      input.current!.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drag, input]);

  // A press beside it closes the list; the field may keep the focus (a press on nothing that takes it).
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: PointerEvent) => { if (!box.current!.contains(e.target as Node)) setDismissed(true); };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    setDismissed(false);
    inputProps.onChange(e);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open && query.trim() !== '' && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.nativeEvent.isComposing) {
      e.preventDefault(); // the list comes back where it was
      setDismissed(false);
      return;
    }
    inputProps.onKeyDown(e);
    if (e.key === 'Escape' && e.defaultPrevented) e.stopPropagation(); // not also the page's Escape
  };

  return (
    <div ref={box} className="search-field">
      <div className="search-field-box">
        <Search size={18} aria-hidden="true" />
        <input
          {...inputProps} className="search-input" type="text" data-search-field={query}
          aria-label="Search Google or type a URL" placeholder="Search Google or type a URL"
          aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? inputProps['aria-activedescendant'] : undefined}
          onChange={onChange} onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); dropCompletion(); }} // as in Chrome: what was typed stays, the completion goes
        />
      </div>
      {open && (
        <ul
          id={listId} className="palette-list search-field-list" role="listbox" aria-label="Suggestions"
          onMouseDown={(e) => e.preventDefault()} // the field keeps the focus
        >
          {results.map((result, index) => <ResultRow key={result.id} result={result} state={state} {...optionProps(index)} />)}
        </ul>
      )}
    </div>
  );
}
