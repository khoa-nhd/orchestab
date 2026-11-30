import { memo, type ClipboardEvent } from 'react';
import { sameValue } from '../../core/commands/board';
import type { Widget } from '../../core/types';
import { useToast } from '../Toasts';
import { useSave } from '../useHost';
import { useDraft } from './Drafts';
import { WidgetFrame } from './WidgetFrame';

const MAX = 20_000; // characters

type Note = Extract<Widget, { kind: 'note' }>;

function Text({ id, title, text }: Note) {
  const save = useSave();
  const toast = useToast();
  const { draft, value } = useDraft(id, text, ({ widgets }) => {
    const note = widgets[id];
    return note?.kind === 'note' ? note.text : undefined;
  }, (next) => save({ type: 'updateWidget', id, patch: { text: next } }));
  /** The browser cuts what does not fit, and says nothing. */
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const { value: before, selectionStart, selectionEnd } = e.currentTarget;
    const pasted = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').length;
    if (before.length - (selectionEnd - selectionStart) + pasted > MAX) {
      toast('A note holds 20,000 characters. The rest of what you pasted was left out.');
    }
  };
  return (
    <textarea
      className="note-text" aria-label={title} placeholder="Write something" rows={3} maxLength={MAX} spellCheck={false}
      value={value} onChange={(e) => draft.change(e.target.value)} onFocus={draft.hold} onBlur={draft.release} onPaste={onPaste}
    />
  );
}

/** Plain text. Compared by value, like the groups. */
export const NoteWidget = memo(function NoteWidget({ widget }: { widget: Note }) {
  return <WidgetFrame widget={widget}><Text {...widget} /></WidgetFrame>;
}, sameValue);
