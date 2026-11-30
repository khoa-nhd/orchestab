import { memo } from 'react';
import { sameValue } from '../../core/commands/board';
import type { Widget } from '../../core/types';
import { useDispatch } from '../useHost';
import { useDraft } from './useDraft';
import { WidgetFrame } from './WidgetFrame';

const MAX = 20_000; // characters

type Note = Extract<Widget, { kind: 'note' }>;

function Text({ id, title, text }: Note) {
  const dispatch = useDispatch();
  const draft = useDraft(text, (next) => dispatch({ type: 'updateWidget', id, patch: { text: next } }));
  return (
    <textarea
      className="note-text" aria-label={title} placeholder="Write something" rows={3} maxLength={MAX} spellCheck={false}
      value={draft.value} onChange={(e) => draft.change(e.target.value)} onFocus={draft.hold} onBlur={draft.release}
    />
  );
}

/** Plain text. Compared by value, like the groups. */
export const NoteWidget = memo(function NoteWidget({ widget }: { widget: Note }) {
  return <WidgetFrame widget={widget}><Text {...widget} /></WidgetFrame>;
}, sameValue);
