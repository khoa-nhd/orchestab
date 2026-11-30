import { useEffect, useRef, useState } from 'react';
import { sameValue } from '../../core/commands/board';
import { useFlush } from './useFlush';

const SAVE_AFTER = 400;

export interface Draft<T> {
  /** What is shown: the draft, or else the state's value. */
  value: T;
  /** The same, as of now and not as of the last render. */
  current: () => T;
  /** Saved after a pause, or at once. */
  change: (next: T, now?: boolean) => void;
  flush: () => void;
  /** Between these two the state's value is not shown: for as long as a field has the focus. */
  hold: () => void;
  release: () => void;
}

/**
 * A value that is edited here and kept in the state. From the first edit on the draft is shown, until the state has it
 * too: what is typed while a save is on its way, or after one that failed, is never replaced.
 */
export function useDraft<T>(value: T, save: (value: T) => Promise<boolean>): Draft<T> {
  const [shown, setShown] = useState<{ value: T } | null>(null);
  const own = useRef({
    value, save, draft: null as { value: T } | null,
    held: false, edited: false, unsaved: false, onItsWay: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined,
  }).current;
  own.value = value;
  own.save = save;

  const put = (draft: { value: T } | null) => {
    own.draft = draft;
    if (!draft) own.edited = false;
    setShown(draft);
  };
  /** The draft has done its work once the state has the same. */
  const settle = () => {
    if (!own.draft || own.unsaved || !sameValue(own.draft.value, own.value)) return;
    own.edited = false;
    if (!own.held) put(null);
  };
  const flush = () => {
    clearTimeout(own.timer);
    const sent = own.draft;
    if (!own.unsaved || !sent) return;
    own.unsaved = false;
    own.onItsWay++;
    void own.save(sent.value).then((saved) => {
      own.onItsWay--;
      if (!saved && own.draft === sent) own.unsaved = true; // until the next flush
      else settle();
    });
  };
  useFlush(flush);

  const previous = useRef(value);
  useEffect(() => {
    const changed = !sameValue(previous.current, value);
    previous.current = value;
    if (!changed) return;
    settle();
    if (own.draft && !own.held && !own.unsaved && own.onItsWay === 0) put(null); // changed elsewhere since
  });

  const current = () => (own.draft ?? own).value;
  return {
    value: (shown ?? { value }).value,
    current,
    change: (next, now = false) => {
      own.edited = true;
      own.unsaved = true;
      put({ value: next });
      clearTimeout(own.timer);
      if (now) flush();
      else own.timer = setTimeout(flush, SAVE_AFTER);
    },
    flush,
    hold: () => {
      own.held = true;
      if (!own.draft) put({ value: own.value });
    },
    release: () => {
      own.held = false;
      flush();
      if (own.draft && !own.edited) put(null);
      else settle();
    },
  };
}
