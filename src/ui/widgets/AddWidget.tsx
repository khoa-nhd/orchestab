import { Link2, ListTodo, Plus, StickyNote } from 'lucide-react';
import type { BoardName, Id } from '../../core/types';
import { MenuButton } from '../ContextMenu';
import { useDispatch } from '../useHost';

const KINDS = [
  { kind: 'links', label: 'Links', icon: Link2 }, { kind: 'note', label: 'Note', icon: StickyNote }, { kind: 'todo', label: 'To-do', icon: ListTodo },
] as const;

/** Adds a widget to a board; links only to Frequent. */
export function AddWidget({ board, workspaceId }: { board: BoardName; workspaceId: Id }) {
  const dispatch = useDispatch();
  const name = board === 'frequent' ? 'Frequent' : 'the tab board';
  return (
    <MenuButton
      className="button quiet" label={`Add to ${name}`} title={`Add to ${name}`} menu="Add"
      items={() => KINDS.filter(({ kind }) => kind !== 'links' || board === 'frequent').map(({ kind, label, icon }) => ({
        label, icon, onSelect: () => dispatch({ type: 'createWidget', workspaceId, board, kind }),
      }))}
    >
      <Plus size={14} /><span>Add</span>
    </MenuButton>
  );
}
