import { Archive, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { Id, Workspace } from '../core/types';
import { menuPoint, useMenu } from './ContextMenu';
import { InlineInput } from './InlineInput';
import { useAppState, useDispatch } from './useHost';
import { useUi } from './useUi';

/** Lets an ordinary mouse wheel move a strip sideways. */
function useSidewaysWheel() {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = strip.current!;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaX !== 0 || element.scrollWidth <= element.clientWidth) return;
      e.preventDefault();
      element.scrollLeft += e.deltaY;
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);
  return strip;
}

export function WorkspaceTabs() {
  const { workspaces, workspaceOrder, activeWorkspaceId } = useAppState();
  const dispatch = useDispatch();
  const ui = useUi();
  const openMenu = useMenu();
  const [renaming, setRenaming] = useState<Id | null>(null);
  const [adding, setAdding] = useState(false);
  const strip = useSidewaysWheel();

  useEffect(() => {
    strip.current!.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [strip, activeWorkspaceId, workspaceOrder.length]);

  const showMenu = (e: MouseEvent<HTMLElement>, { id, name }: Workspace) => {
    e.preventDefault();
    openMenu({
      label: name, at: menuPoint(e), opener: e.currentTarget,
      items: [
        { label: 'Rename', icon: Pencil, onSelect: () => setRenaming(id) },
        { label: 'Move all tabs to Inactive', icon: Archive, onSelect: () => dispatch({ type: 'stashWorkspace', id }) },
        'separator',
        {
          label: 'Delete workspace', icon: Trash2, danger: true, disabled: workspaceOrder.length < 2,
          onSelect: () => ui.requestDelete({ kind: 'workspace', id }),
        },
      ],
    });
  };

  return (
    <nav className="workspaces" aria-label="Workspaces">
      <div ref={strip} className="workspace-strip">
        {workspaceOrder.map((id) => workspaces[id]!).map((w) => (
          // The button stays in place under the field, so that the focus can return to it.
          <span key={w.id} className="workspace" data-renaming={renaming === w.id || undefined}>
            <button
              className="workspace-tab" aria-current={w.id === activeWorkspaceId || undefined} title={w.name}
              onClick={() => dispatch({ type: 'selectWorkspace', id: w.id })}
              onDoubleClick={() => setRenaming(w.id)} onContextMenu={(e) => showMenu(e, w)}
            >
              {w.name}
            </button>
            {renaming === w.id && (
              <InlineInput
                className="workspace-input" label="Workspace name" initial={w.name} onBlur="submit" close={() => setRenaming(null)}
                submit={(text) => { if (text.trim() && text.trim() !== w.name) dispatch({ type: 'renameWorkspace', id: w.id, name: text.trim() }); }}
              />
            )}
          </span>
        ))}
        {adding && (
          <InlineInput
            className="workspace-input new" label="New workspace name" placeholder="Name" onBlur="cancel" close={() => setAdding(false)}
            submit={(text) => { if (text.trim()) dispatch({ type: 'createWorkspace', name: text.trim() }); }}
          />
        )}
      </div>
      <button className="icon-button" aria-label="New workspace" title="New workspace" onClick={() => setAdding(true)}><Plus size={14} /></button>
    </nav>
  );
}
