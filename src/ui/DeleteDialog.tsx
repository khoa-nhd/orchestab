import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { AppState, Command, Id, Widget } from '../core/types';
import { groupTitle, tabTitle } from './names';
import { useAppState, useDispatch } from './useHost';
import { useDrafts, type DraftStore } from './widgets/Drafts';

export type DeleteTarget = { kind: 'group' | 'workspace' | 'widget'; id: Id } | { kind: 'inactive'; ids: Id[] };

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
const UNSAVED_LINK = 'a link that is not saved yet';

function contents(widget: Widget, writing: boolean): string {
  switch (widget.kind) {
    case 'links': return [
      ...(widget.links.length > 0 ? [count(widget.links.length, 'link')] : []), ...(writing ? [UNSAVED_LINK] : []),
    ].join(' and ');
    case 'note': return 'text';
    case 'todo': return count(widget.items.length, 'item');
  }
}

interface About {
  title: string; text: string;
  /** Where a workspace's tabs can go; empty when there is nothing to choose. */
  heirs: { id: Id; name: string }[];
}

const stillInactive = (state: AppState, ids: Id[]) => ids.filter((id) => state.tabs[id]?.status === 'inactive');

function aboutWorkspace(state: AppState, drafts: DraftStore, id: Id): About | null {
  const workspace = state.workspaces[id];
  const heirs = state.workspaceOrder.filter((other) => other !== id).map((other) => state.workspaces[other]!);
  if (!workspace || heirs.length === 0) return null;
  const tabs = Object.values(state.groups).reduce((sum, g) => sum + (g.workspaceId === id ? g.tabIds.length : 0), 0);
  const inactive = workspace.inactiveTabIds.length;
  const widgets = Object.values(state.widgets).filter((w) => w.workspaceId === id);
  const writing = widgets.some((w) => drafts.forms.has(w.id));
  const holds = `This workspace has ${count(tabs, 'tab')}${inactive ? ` and ${inactive} in Inactive` : ''}.`;
  const choice = ` Dissolve moves them to another workspace. Close closes the tabs${inactive ? ' and removes the Inactive entries' : ''}.`;
  const lost = widgets.length === 0 ? '' : ` Either way, ${count(widgets.length, 'widget')} ${widgets.length === 1 ? 'is' : 'are'} deleted with it${
    writing ? `, and ${UNSAVED_LINK}` : ''}.`;
  return {
    title: `“${workspace.name}”`, text: holds + choice + lost,
    heirs: tabs + inactive > 0 ? heirs.map((w) => ({ id: w.id, name: w.name })) : [],
  };
}

/** What the dialog says; null once the target is gone. */
function describe(state: AppState, drafts: DraftStore, target: DeleteTarget): About | null {
  switch (target.kind) {
    case 'group': {
      const group = state.groups[target.id];
      const text = `This group has ${count(group?.tabIds.length ?? 0, 'tab')}. Dissolve keeps them in Ungrouped. Close closes them.`;
      return group ? { title: `“${groupTitle(group)}”`, text, heirs: [] } : null;
    }
    case 'widget': {
      const widget = state.widgets[target.id];
      return widget ? {
        title: `“${widget.title}”`, heirs: [],
        text: `It has ${contents(drafts.latest(widget), drafts.forms.has(widget.id))}. This cannot be undone.`,
      } : null;
    }
    case 'inactive': {
      const ids = stillInactive(state, target.ids);
      const [first] = ids;
      if (first === undefined) return null;
      return {
        title: target.ids.length === 1 ? `“${tabTitle(state.tabs[first]!)}”` : count(ids.length, 'tab'), heirs: [],
        text: `${ids.length === 1 ? 'It is' : 'They are'} removed from Inactive for good. This can't be undone.`,
      };
    }
    case 'workspace': return aboutWorkspace(state, drafts, target.id);
  }
}

function removal(state: AppState, target: DeleteTarget, mode: 'dissolve' | 'close', heir: Id | undefined): Command {
  switch (target.kind) {
    case 'group': return { type: 'deleteGroup', id: target.id, mode };
    case 'widget': return { type: 'deleteWidget', id: target.id };
    case 'inactive': return { type: 'deleteInactive', tabIds: stillInactive(state, target.ids) };
    case 'workspace': return {
      type: 'deleteWorkspace', id: target.id, mode, ...(mode === 'dissolve' && heir !== undefined ? { targetId: heir } : {}),
    };
  }
}

export function DeleteDialog({ target, onClose }: { target: DeleteTarget; onClose: () => void }) {
  const state = useAppState();
  const drafts = useDrafts();
  const about = describe(state, drafts, target);
  const dispatch = useDispatch();
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [chosen, setChosen] = useState<Id>();
  const titleId = useId();
  const textId = useId();

  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    cancel.current?.focus();
    return () => opener.current?.focus();
  }, []);
  useEffect(() => { if (!about) onClose(); }, [about, onClose]);
  if (!about) return null;

  const heir = (about.heirs.find((w) => w.id === chosen) ?? about.heirs[0])?.id;
  const remove = (mode: 'dissolve' | 'close') => {
    // What opened it goes away with what is deleted.
    if (target.kind === 'inactive') opener.current = document.querySelector('[data-inactive-toggle]');
    if (target.kind === 'workspace') drafts.flush(); // so that undo has it
    onClose();
    void dispatch(removal(state, target, mode, heir));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      const stops = [...dialog.current!.querySelectorAll<HTMLElement>('button, select')];
      const at = stops.indexOf(document.activeElement as HTMLElement); // -1: the dialog itself, after a click on its text
      e.preventDefault();
      if (at < 0) return stops.at(e.shiftKey ? -1 : 0)!.focus();
      stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
    }
  };
  return createPortal(
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={dialog} className="dialog" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}
        onKeyDown={onKeyDown}
      >
        <p id={titleId} className="dialog-title">{`Delete ${about.title}?`}</p>
        <p id={textId} className="dialog-text">{about.text}</p>
        {about.heirs.length > 0 && (
          <label className="dialog-field">
            <span>Move tabs to</span>
            <select className="select" value={heir} onChange={(e) => setChosen(e.target.value)}>
              {about.heirs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
        )}
        <div className="dialog-buttons">
          <button ref={cancel} className="button" onClick={onClose}>Cancel</button>
          <span className="spacer" />
          {target.kind === 'widget' || target.kind === 'inactive' ? (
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
