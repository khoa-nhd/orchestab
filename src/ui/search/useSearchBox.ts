import {
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type CompositionEvent, type KeyboardEvent,
} from 'react';
import { textOf, type SearchResult } from '../../core/search';
import { completionFor, suggest, type Remote } from '../../core/suggest';
import { useAppState, useHost } from '../useHost';

const PAUSE = 100; // ms after the last change of the text before history and Google are asked
const BURST = 50; // ms: edits closer than this come from a program (an input method), not from keys pressed by hand

type Completion = { resultId: string; rest: string };

export interface SearchBoxOptions {
  /** Most results. */
  limit: number;
  /** The text it starts with; it is not completed. Read when the field mounts only: later values change nothing. */
  initialQuery?: string;
  onRun: (result: SearchResult) => void;
  onEscape: () => void;
}

const isEmpty = (r: Remote) => r.pages.length + r.searches.length + r.google.length === 0;
const caretAtEnd = (el: HTMLInputElement, text: string) => (
  el.value === text && el.selectionStart === text.length && el.selectionEnd === text.length
);

/**
 * An answer for an earlier text, while the one for this text is on its way, so rows do not blink at each key: history
 * pages and past searches are matched against the text again by suggest(); Google's suggestions must start with it.
 */
function remoteFor(typed: string, remote: { query: string; remote: Remote } | undefined): Remote | undefined {
  if (!remote || remote.query === typed) return remote?.remote;
  const text = textOf(typed);
  return { ...remote.remote, google: remote.remote.google.filter((g) => textOf(g).startsWith(text)) };
}

/**
 * A search field with its results: what is typed, history and Google asked once typing pauses, the marked result, and
 * Chrome's inline completion (the rest of an address filled in after the caret, selected). What it returns goes onto
 * the field (`inputProps`) and onto each result row (`optionProps`).
 */
export function useSearchBox({ limit, initialQuery = '', onRun, onEscape }: SearchBoxOptions) {
  const host = useHost();
  const state = useAppState();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(initialQuery); // never with the completion
  const [remote, setRemote] = useState<{ query: string; remote: Remote }>();
  const [marked, setMarked] = useState<string | null>(null); // a result's id once the user moved the mark; null: the default
  const [completion, setCompletion] = useState<Completion | null>(null);
  const composing = useRef(false); // an input method is at work
  const inserted = useRef(false); // the last change of the text added to it: a completion may follow
  // When a Backspace took only the completion: an input method's Backspace meant the typed letter before it, too.
  const owed = useRef<number | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null); // where it last moved over the rows
  const latest = useRef(remote);
  latest.current = remote;

  const results = useMemo(
    () => suggest(state, typed, remoteFor(typed, remote), limit),
    [state, typed, remote, limit],
  );
  const shown = completion && results.some((r) => r.id === completion.resultId) ? completion : null;
  const value = shown ? typed + shown.rest : typed;
  const at = useMemo(() => {
    const found = results.findIndex((r) => r.id === (shown?.resultId ?? marked));
    if (found >= 0 || typed.trim() === '') return Math.max(0, found);
    // No completion (none matches, or Backspace took it): Enter searches Google, as in Chrome.
    return Math.max(0, results.findIndex((r) => r.kind === 'web'));
  }, [results, shown, marked, typed]);
  const optionId = (index: number) => `${id}-${index}`;
  const listId = `${id}-list`;

  // History and Google, once typing pauses. A newer text aborts what was asked before. An empty answer, when the rows
  // shown hold nothing from history or Google either, changes nothing.
  const google = state.settings.googleSuggestions;
  useEffect(() => {
    if (!host.suggest || typed.trim() === '') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      host.suggest!(typed, { google, signal: controller.signal }).then((answer) => {
        if (controller.signal.aborted) return;
        const before = latest.current;
        if (isEmpty(answer) && (!before || isEmpty(before.remote))) return;
        setRemote({ query: typed, remote: answer });
      }, () => {}); // aborted: a newer text asks for itself (a source that fails answers empty)
    }, PAUSE);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [host, typed, google]);

  // An answer for exactly this text may complete it late, if nothing happened to the field since, the mark was not
  // moved and the last change added to the text.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || remote?.query !== typed || completion || marked !== null || !inserted.current || composing.current) return;
    if (!caretAtEnd(el, typed)) return;
    const found = completionFor(typed, results);
    if (found) setCompletion(found);
  }, [remote]); // only when an answer arrives

  // The completion is the selected end of the field.
  useLayoutEffect(() => {
    if (shown) input.current?.setSelectionRange(typed.length, typed.length + shown.rest.length);
  }, [typed, shown?.resultId, shown?.rest]);

  // The rows of the last answer still count while it was for the start of this text: a completion stays while what is
  // typed matches it (completionFor wants the address to start with the text).
  const completeNow = (text: string) => {
    const known = remote && textOf(text).startsWith(textOf(remote.query)) ? remoteFor(text, remote) : undefined;
    return completionFor(text, suggest(state, text, known, limit)) ?? null;
  };
  /** The field shows what was typed again: the completion goes, as in Chrome when the field is left. */
  const dropCompletion = () => setCompletion(null);
  const mark = (index: number) => {
    setMarked(results[(index + results.length) % results.length]!.id);
    setCompletion(null); // the field shows what was typed again
  };

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    let text = el.value;
    const inputType = (e.nativeEvent as Partial<InputEvent>).inputType ?? '';
    const time = e.nativeEvent.timeStamp;
    const atEnd = caretAtEnd(el, text);
    const burst = owed.current !== null && time - owed.current <= BURST;
    // Telex input methods replace a letter by sending Backspace and the new one: with a completion shown, that
    // Backspace took only the completion. Further Backspaces of the burst act on the text; the letter is taken at the end.
    if (inputType.startsWith('delete')) owed.current = (shown && text === typed) || burst ? time : null;
    else {
      const replacing = burst && inputType.startsWith('insert') && atEnd && text.startsWith(typed);
      if (replacing) text = typed.slice(0, -1) + text.slice(typed.length);
      owed.current = null;
    }
    const grew = inputType.startsWith('insert') || (inputType === '' && text.length > typed.length);
    inserted.current = grew && !composing.current && atEnd;
    setTyped(text);
    setMarked(null);
    setCompletion(inserted.current ? completeNow(text) : null);
  };
  const onCompositionStart = () => { composing.current = true; };
  const onCompositionEnd = (e: CompositionEvent<HTMLInputElement>) => {
    composing.current = false;
    if (!caretAtEnd(e.currentTarget, typed)) return;
    inserted.current = true;
    setMarked(null);
    setCompletion(completeNow(typed));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || composing.current) return; // the keys are the input method's
    switch (e.key) {
      case 'ArrowDown': mark(at + 1); break;
      case 'ArrowUp': mark(at - 1); break;
      case 'Enter': if (!e.shiftKey && !e.repeat) onRun(results[at]!); break; // once per press, not while held
      case 'Escape': onEscape(); break;
      default: return;
    }
    e.preventDefault();
  };

  return {
    /** What was typed, without the completion. */
    query: typed,
    results,
    /** The index of the marked result. */
    at,
    inputProps: {
      ref: input, value, role: 'combobox', 'aria-expanded': true, 'aria-controls': listId, 'aria-autocomplete': 'both',
      'aria-activedescendant': optionId(at), spellCheck: false, autoComplete: 'off',
      onChange, onKeyDown, onCompositionStart, onCompositionEnd,
    } as const,
    optionProps: (index: number) => ({
      id: optionId(index),
      selected: index === at,
      // Only a pointer that moved: rows moving under a still one (late results) do not mark.
      onHover: ({ clientX: x, clientY: y }: { clientX: number; clientY: number }) => {
        if (pointer.current?.x === x && pointer.current.y === y) return;
        pointer.current = { x, y };
        if (index !== at) mark(index);
      },
      onPick: () => onRun(results[index]!),
    }),
    listId,
    dropCompletion,
  };
}
