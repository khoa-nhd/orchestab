import { Link2, ListTodo, Plus, SquarePlus, StickyNote } from 'lucide-react';
import type { BoardName, Id } from '../../core/types';
import { MenuButton } from '../ContextMenu';
import { useDispatch } from '../useHost';

const KINDS = [
  { kind: 'links', label: 'Links', icon: Link2 }, { kind: 'note', label: 'Note', icon: StickyNote }, { kind: 'todo', label: 'To-do', icon: ListTodo },
] as const;

/** Adds a widget to a board; links only to Frequent. For the tab board it is one of the tools in the top bar. */
export function AddWidget({ board, workspaceId }: { board: BoardName; workspaceId: Id }) {
  const dispatch = useDispatch();
  const inFrequent = board === 'frequent';
  const name = inFrequent ? 'Frequent' : 'the tab board';
  return (
    <MenuButton
      className={inFrequent ? 'button quiet' : 'icon-button'} label={`Add to ${name}`} title={`Add to ${name}`} menu="Add"
      items={() => KINDS.filter(({ kind }) => kind !== 'links' || inFrequent).map(({ kind, label, icon }) => ({
        label, icon, onSelect: () => dispatch({ type: 'createWidget', workspaceId, board, kind }),
      }))}
    >
      {inFrequent ? <><Plus size={14} /><span>Add</span></> : <SquarePlus size={16} />}
    </MenuButton>
  );
}
