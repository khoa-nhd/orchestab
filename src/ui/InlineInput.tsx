import { useLayoutEffect, useRef } from 'react';

interface Props {
  label: string; initial?: string; placeholder?: string; className?: string;
  /** Leaving the field: keep what was typed (a name) or drop it (an address). */
  onBlur: 'submit' | 'cancel';
  submit: (text: string) => void;
  /** Called once, before submit or on cancelling. */
  close: () => void;
}

/** A field that replaces what it edits. Enter and Escape give the focus back to where it was. */
export function InlineInput({ label, initial = '', placeholder, className = '', onBlur, submit, close }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const done = useRef(false);
  useLayoutEffect(() => {
    if (document.activeElement !== input.current) opener.current = document.activeElement as HTMLElement | null;
    input.current!.focus();
    input.current!.select();
  }, []);
  const finish = (save: boolean, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    const text = input.current!.value;
    close();
    if (save) submit(text);
    if (refocus && opener.current?.isConnected) opener.current.focus();
  };
  return (
    <input
      ref={input} className={`inline-input ${className}`} aria-label={label} placeholder={placeholder} defaultValue={initial}
      spellCheck={false} autoComplete="off"
      onBlur={(e) => {
        // Still the active element: it is the window that lost the focus, and the field will have it back.
        if (document.activeElement !== e.currentTarget) finish(onBlur === 'submit', false);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return; // an input method, a Vietnamese one for example, is still at work
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        finish(e.key === 'Enter', true);
      }}
    />
  );
}
