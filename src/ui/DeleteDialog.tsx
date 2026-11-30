import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { AppState, Command, Id, Widget } from '../core/types';
import { groupTitle } from './names';
import { useAppState, useDispatch } from './useHost';
import { useDrafts, type DraftStore } from './widgets/Drafts';

export interface DeleteTarget { kind: 'group' | 'workspace' | 'widget'; id: Id }

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

function contents(widget: Widget, writing: boolean): string {
  switch (widget.kind) {
    case 'links': return [
      ...(widget.links.length > 0 ? [count(widget.links.length, 'link')] : []), ...(writing ? ['a link that is not saved yet'] : []),
    ].join(' and ');
    case 'note': return 'text';
    case 'todo': return count(widget.items.length, 'item');
  }
}

function removal({ kind, id }: DeleteTarget, mode: 'dissolve' | 'close'): Command {
  switch (kind) {
    case 'group': return { type: 'deleteGroup', id, mode };
    case 'workspace': return { type: 'deleteWorkspace', id, mode };
    case 'widget': return { type: 'deleteWidget', id };
  }
}

/** What the dialog says; null once the target is gone. */
function describe(state: AppState, drafts: DraftStore, { kind, id }: DeleteTarget): { name: string; text: string } | null {
  if (kind === 'group') {
    const group = state.groups[id];
    return group ? {
      name: groupTitle(group),
      text: `This group has ${count(group.tabIds.length, 'tab')}. Dissolve keeps them in Ungrouped. Close closes them.`,
    } : null;
  }
  if (kind === 'widget') {
    const widget = state.widgets[id];
    return widget ? { name: widget.title, text: `It has ${contents(drafts.latest(widget), drafts.forms.has(id))}. This cannot be undone.` } : null;
  }
  const workspace = state.workspaces[id];
  const heir = state.workspaces[state.workspaceOrder.find((other) => other !== id) ?? ''];
  if (!workspace || !heir) return null;
  const tabs = Object.values(state.groups).reduce((sum, g) => sum + (g.workspaceId === id ? g.tabIds.length : 0), 0);
  const inactive = workspace.inactiveTabIds.length;
  const widgets = Object.values(state.widgets).filter((w) => w.workspaceId === id).length;
  return {
    name: workspace.name,
    text: `This workspace has ${count(tabs, 'tab')}${inactive ? ` and ${inactive} in Inactive` : ''}. `
      + `Dissolve moves them to “${heir.name}”. Close closes the tabs${inactive ? ' and removes the Inactive entries' : ''}.`
      + (widgets ? ` Either way, ${count(widgets, 'widget')} ${widgets === 1 ? 'is' : 'are'} deleted with it.` : ''),
  };
}

export function DeleteDialog({ target, onClose }: { target: DeleteTarget; onClose: () => void }) {
  const about = describe(useAppState(), useDrafts(), target);
  const dispatch = useDispatch();
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    cancel.current?.focus();
    return () => opener?.focus();
  }, []);
  useEffect(() => { if (!about) onClose(); }, [about, onClose]);
  if (!about) return null;

  const remove = (mode: 'dissolve' | 'close') => {
    onClose();
    dispatch(removal(target, mode));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      const buttons = [...dialog.current!.querySelectorAll('button')];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement); // -1: the dialog itself, after a click on its text
      e.preventDefault();
      if (at < 0) return buttons.at(e.shiftKey ? -1 : 0)!.focus();
      buttons[(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]!.focus();
    }
  };
  return createPortal(
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={dialog} className="dialog" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}
        onKeyDown={onKeyDown}
      >
        <p id={titleId} className="dialog-title">{`Delete “${about.name}”?`}</p>
        <p id={textId} className="dialog-text">{about.text}</p>
        <div className="dialog-buttons">
          <button ref={cancel} className="button" onClick={onClose}>Cancel</button>
          <span className="spacer" />
          {target.kind === 'widget' ? (
            <button className="button danger" onClick={() => remove('close')}>Delete</button>
          ) : (
            <>
              <button className="button danger" onClick={() => remove('close')}>Close</button>
              <button className="button primary" onClick={() => remove('dissolve')}>Dissolve</button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
