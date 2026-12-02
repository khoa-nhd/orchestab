import { Archive, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps, type MouseEvent } from 'react';
import type { Id, Workspace } from '../core/types';
import { menuPoint, useMenu } from './ContextMenu';
import { boxOf, placeOn, useDropTarget, useIsDragged, type Resolve } from './dnd/dragStore';
import { insertionAt, lineBeside } from './dnd/insertion';
import { InlineInput } from './InlineInput';
import { useAppState, useDispatch, useStashWorkspace } from './useHost';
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

/** Tabs and groups go into a workspace; a workspace's own tab goes between the others. */
const onWorkspaces: Resolve = (point, item, hit) => {
  const tab = hit.closest<HTMLElement>('[data-workspace-id]');
  if (item.kind !== 'workspace') return tab ? placeOn({ kind: 'workspace', id: tab.dataset.workspaceId! }, tab) : null;
  const tabs = [...hit.closest('nav')!.querySelectorAll('[data-workspace-id]')].map(boxOf);
  const found = insertionAt('icon', tabs, point); // they stand in a row
  return found && {
    target: { kind: 'workspaceOrder', index: found.index }, mark: { kind: 'line', box: lineBeside('icon', tabs[found.at]!, found.side) },
  };
};

export function WorkspaceTabs() {
  const { workspaces, workspaceOrder, activeWorkspaceId } = useAppState();
  const dispatch = useDispatch();
  const stashWorkspace = useStashWorkspace();
  const ui = useUi();
  const openMenu = useMenu();
  const [renaming, setRenaming] = useState<Id | null>(null);
  const { addingWorkspace: adding, setAddingWorkspace: setAdding } = ui;
  const strip = useSidewaysWheel();
  const dropTarget = useDropTarget(onWorkspaces);

  useEffect(() => {
    strip.current!.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [strip, activeWorkspaceId, workspaceOrder.length]);

  const showMenu = (e: MouseEvent<HTMLElement>, { id, name }: Workspace) => {
    e.preventDefault();
    openMenu({
      label: name, at: menuPoint(e), opener: e.currentTarget,
      items: [
        { label: 'Rename', icon: Pencil, onSelect: () => setRenaming(id) },
        { label: 'Move all tabs to Inactive', icon: Archive, onSelect: () => void stashWorkspace(id) },
        'separator',
        {
          label: 'Delete workspace', icon: Trash2, danger: true, disabled: workspaceOrder.length < 2,
          onSelect: () => ui.requestDelete({ kind: 'workspace', id }),
        },
      ],
    });
  };

  return (
    <nav ref={dropTarget} className="workspaces" aria-label="Workspaces">
      <div ref={strip} className="workspace-strip">
        {workspaceOrder.map((id) => workspaces[id]!).map((w) => (
          // The button stays in place under the field, so that the focus can return to it.
          <span key={w.id} className="workspace" data-renaming={renaming === w.id || undefined}>
            <WorkspaceTab
              id={w.id} aria-current={w.id === activeWorkspaceId || undefined} title={w.name}
              onClick={() => dispatch({ type: 'selectWorkspace', id: w.id })}
              onDoubleClick={() => setRenaming(w.id)} onContextMenu={(e) => showMenu(e, w)}
            >
              {w.name}
            </WorkspaceTab>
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

function WorkspaceTab({ id, ...rest }: Omit<ComponentProps<'button'>, 'id'> & { id: Id }) {
  const dragged = useIsDragged('workspace', id);
  return <button {...rest} className="workspace-tab" data-workspace-id={id} data-dragged={dragged || undefined} />;
}
