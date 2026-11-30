import { Plus, X } from 'lucide-react';
import { memo, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { sameValue } from '../../core/commands/board';
import type { Id, Widget } from '../../core/types';
import { useSave } from '../useHost';
import { useDraft } from './Drafts';
import { useFlush } from './useFlush';
import { WidgetFrame } from './WidgetFrame';

type Todo = Extract<Widget, { kind: 'todo' }>;
type Item = Todo['items'][number];

/** The window, not the field, has lost the focus: the field will have it back. */
const stays = (e: FocusEvent<HTMLElement>) => document.activeElement === e.currentTarget;

function Items({ id, title, items }: Todo) {
  const save = useSave();
  // The draft is the whole list, so that quick changes build on each other and not on what has come back so far.
  const { draft, value, current } = useDraft(id, items, ({ widgets }) => {
    const todo = widgets[id];
    return todo?.kind === 'todo' ? todo.items : undefined;
  }, (next) => save({ type: 'updateWidget', id, patch: { items: next } }));
  const list = useRef<HTMLUListElement>(null);
  const addField = useRef<HTMLInputElement>(null);
  const typed = useRef(''); // in the field for a new one
  const [text, setText] = useState('');

  const type = (next: string) => {
    typed.current = next;
    setText(next);
  };
  const add = () => {
    const name = typed.current.trim();
    type('');
    if (name) draft.change([...current(), { id: crypto.randomUUID(), text: name, done: false }], true);
  };
  useFlush(() => { if (typed.current.trim()) add(); });
  const edit = (itemId: Id, patch: Partial<Item>, now: boolean) => (
    draft.change(current().map((i) => (i.id === itemId ? { ...i, ...patch } : i)), now)
  );
  const remove = (itemId: Id) => draft.change(current().filter((i) => i.id !== itemId), true);

  const onAddKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') add();
    else if (e.key === 'Escape' && typed.current) type('');
    else return;
    e.preventDefault();
  };
  const onItemKey = (e: KeyboardEvent<HTMLTextAreaElement>, at: number) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') addField.current!.focus();
    // Leaving an empty one removes it.
    else if (e.key === 'Backspace' && e.currentTarget.value === '') (list.current!.querySelectorAll('textarea')[at - 1] ?? addField.current!).focus();
    else return;
    e.preventDefault();
  };
  const onItemBlur = (e: FocusEvent<HTMLTextAreaElement>, itemId: Id) => {
    if (e.currentTarget.value.trim() || stays(e)) draft.flush();
    else remove(itemId);
  };

  return (
    <>
      <ul ref={list} className="todo-items">
        {value.map(({ id: itemId, text: name, done }, at) => (
          <li key={itemId} className="todo-item" data-done={done || undefined}>
            <input type="checkbox" aria-label={name || 'Empty'} checked={done} onChange={(e) => edit(itemId, { done: e.target.checked }, true)} />
            <textarea
              className="todo-text" aria-label="To-do" rows={1} spellCheck={false} value={name}
              onChange={(e) => edit(itemId, { text: e.target.value.replace(/\n/g, ' ') }, false)}
              onKeyDown={(e) => onItemKey(e, at)} onBlur={(e) => onItemBlur(e, itemId)}
            />
            <button
              className="todo-delete" aria-label={`Delete ${name || 'empty'}`} title="Delete"
              onClick={() => {
                addField.current!.focus();
                remove(itemId);
              }}
            >
              <X size={12} />
            </button>
          </li>
        ))}
      </ul>
      <div className="todo-add">
        <Plus size={14} aria-hidden="true" />
        <input
          ref={addField} aria-label={`Add to ${title}`} placeholder="Add a to-do" spellCheck={false} autoComplete="off" value={text}
          onChange={(e) => type(e.target.value)} onKeyDown={onAddKey} onBlur={(e) => { if (!stays(e)) add(); }}
        />
      </div>
    </>
  );
}

/** Compared by value, like the groups. */
export const TodoWidget = memo(function TodoWidget({ widget }: { widget: Todo }) {
  const done = widget.items.filter((i) => i.done).length;
  const count = `${done} of ${widget.items.length} done`;
  return (
    <WidgetFrame
      widget={widget}
      aside={widget.items.length > 0 && <span className="panel-count" title={count}>{`${done}/${widget.items.length}`}</span>}
    >
      <Items {...widget} />
    </WidgetFrame>
  );
}, sameValue);
