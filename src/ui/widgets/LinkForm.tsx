import { useEffect, useRef, useState, type FormEvent } from 'react';
import { resolveInput } from '../../core/search';
import type { Id, Link } from '../../core/types';
import { useDragStore } from '../dnd/dragStore';
import { hostname } from '../names';

interface Props {
  label: string;
  widgetId: Id;
  link?: Link;
  submit: (link: { url: string; title: string }) => void;
  close: () => void;
}

/** Adds a link, or changes one. */
export function LinkForm({ label, widgetId, link, submit, close }: Props) {
  const drag = useDragStore();
  const address = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    address.current!.focus();
    address.current!.select();
  }, []);

  const save = (): boolean => {
    const text = address.current!.value.trim();
    if (!text) return false;
    const url = text === link?.url ? text : resolveInput(text);
    close();
    submit({ url, title: title.current!.value.trim() || hostname(url) });
    return true;
  };
  const latest = useRef(save);
  latest.current = save;
  // A widget that is put elsewhere is a new element: what is written here would be gone.
  useEffect(() => drag.subscribeItem(() => {
    if (drag.item?.kind === 'panel' && drag.item.panel.id === widgetId) latest.current();
  }), [drag, widgetId]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (save()) return;
    setMissing(true);
    address.current!.focus();
  };
  return (
    <form
      className="link-form" aria-label={label} noValidate onSubmit={onSubmit}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        close();
      }}
    >
      <input
        ref={address} className="inline-input" aria-label="Address" aria-invalid={missing || undefined} placeholder="Address or search"
        defaultValue={link?.url} spellCheck={false} autoComplete="off" onChange={() => setMissing(false)}
      />
      <input ref={title} className="inline-input" aria-label="Title" placeholder="Title" defaultValue={link?.title} spellCheck={false} autoComplete="off" />
      <div className="link-form-buttons">
        <button type="button" className="button quiet" onClick={close}>Cancel</button>
        <button type="submit" className="button">Save</button>
      </div>
    </form>
  );
}
