import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { resolveInput } from '../../core/search';
import { useDragStore } from '../dnd/dragStore';
import { hostname } from '../names';
import { useDrafts } from './Drafts';
import type { FormDraft } from './linkForms';

interface Props {
  form: FormDraft;
  /** True: the link is in the widget. */
  submit: (link: { url: string; title: string }) => Promise<boolean>;
}

/** Adds a link, or changes one. It stays until that has been done, or until it is cancelled. */
export function LinkForm({ form, submit }: Props) {
  const { key, widgetId, linkId, url, title, fresh, saving } = form;
  const { forms } = useDrafts();
  const drag = useDragStore();
  const address = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!fresh) return;
    address.current!.focus();
    address.current!.select();
    forms.change(key, { fresh: false });
  }, [fresh, forms, key]);
  // One that is out of sight and has nothing in it is not worth keeping.
  useEffect(() => () => {
    const left = forms.all().get(key);
    if (left && !left.written && !left.fresh) forms.close(key);
  }, [forms, key]);

  const close = () => forms.close(key);
  /** False: there is no address. */
  const save = (): boolean => {
    const form = forms.all().get(key);
    const text = form?.url.trim();
    if (!form || !text) return false;
    if (form.saving) return true;
    const resolved = resolveInput(text);
    forms.change(key, { saving: true });
    void submit({ url: resolved, title: form.title.trim() || hostname(resolved) }).then((saved) => {
      if (saved) close();
      else forms.change(key, { saving: false });
    });
    return true;
  };
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => drag.subscribeItem(() => {
    if (drag.item?.kind === 'panel' && drag.item.panel.id === widgetId) latest.current();
  }), [drag, widgetId]);

  const onChange = (field: 'url' | 'title') => (e: ChangeEvent<HTMLInputElement>) => {
    if (field === 'url') setMissing(false);
    forms.change(key, { [field]: e.target.value, written: true });
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (save()) return;
    setMissing(true);
    address.current!.focus();
  };
  return (
    <form
      className="link-form" aria-label={linkId === null ? 'Add a link' : 'Edit link'} aria-busy={saving || undefined} noValidate onSubmit={onSubmit}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        close();
      }}
    >
      <input
        ref={address} className="inline-input" aria-label="Address" aria-invalid={missing || undefined} placeholder="Address or search"
        value={url} readOnly={saving} spellCheck={false} autoComplete="off" onChange={onChange('url')}
      />
      <input
        className="inline-input" aria-label="Title" placeholder="Title"
        value={title} readOnly={saving} spellCheck={false} autoComplete="off" onChange={onChange('title')}
      />
      <div className="link-form-buttons">
        <button type="button" className="button quiet" onClick={close}>Cancel</button>
        <button type="submit" className="button">Save</button>
      </div>
    </form>
  );
}
