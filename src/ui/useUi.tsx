import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Id, Widget } from '../core/types';
import { DeleteDialog, type DeleteTarget } from './DeleteDialog';
import { useDispatch, useHost } from './useHost';
import { useDrafts } from './widgets/Drafts';

/** What the page shows beyond the state, for as long as the page lives. */
export interface Ui {
  frequentOpen: boolean; setFrequentOpen: (open: boolean) => void;
  settingsOpen: boolean; setSettingsOpen: (open: boolean) => void;
  paletteOpen: boolean; setPaletteOpen: (open: boolean) => void;
  /** The text the palette opens with: empty, unless it was opened with some. */
  paletteQuery: string;
  /** Opens the palette with this text in its field. */
  openPalette: (query?: string) => void;
  /** Whether the name of a new workspace is being entered. */
  addingWorkspace: boolean; setAddingWorkspace: (adding: boolean) => void;
  /** The group whose name is being edited. */
  renamingGroupId: Id | null; setRenamingGroupId: (id: Id | null) => void;
  /** Adds a group to the workspace, with these tabs, and edits its name. */
  createGroup: (workspaceId: Id, tabIds?: Id[]) => void;
  /** Deletes what is empty, else asks first. */
  requestDelete: (target: DeleteTarget) => void;
}

const GROUP_WAIT = 3_000; // a group that appears later is not the one that was asked for

function isEmpty(widget: Widget): boolean {
  switch (widget.kind) {
    case 'links': return widget.links.length === 0;
    case 'note': return widget.text.trim() === '';
    case 'todo': return widget.items.length === 0;
  }
}

const UiContext = createContext<Ui | null>(null);

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error('No UI context');
  return ui;
}

export function UiProvider({ children }: { children: ReactNode }) {
  const host = useHost();
  const dispatch = useDispatch();
  const drafts = useDrafts();
  const [frequentOpen, setFrequentOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [palette, setPalette] = useState({ open: false, query: '' });
  const [addingWorkspace, setAddingWorkspace] = useState(false);
  const [renamingGroupId, setRenamingGroupId] = useState<Id | null>(null);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const asked = useRef<{ workspaceId: Id; known: Set<Id>; until: number } | null>(null); // known: the groups there were

  // The engine names the new group: it is the one that was not there before.
  useEffect(() => host.subscribe(() => {
    if (!asked.current) return;
    const { workspaceId, known, until } = asked.current;
    const created = Object.values(host.getState().groups)
      .find((g) => !known.has(g.id) && g.kind === 'normal' && g.workspaceId === workspaceId);
    if (!created) return;
    asked.current = null;
    if (Date.now() > until) return;
    setRenamingGroupId(created.id);
  }), [host]);

  const createGroup = useCallback((workspaceId: Id, tabIds?: Id[]) => {
    asked.current = { workspaceId, known: new Set(Object.keys(host.getState().groups)), until: Date.now() + GROUP_WAIT };
    dispatch({ type: 'createGroup', workspaceId, ...(tabIds ? { tabIds } : {}) });
  }, [host, dispatch]);

  const requestDelete = useCallback((target: DeleteTarget) => {
    const { groups, workspaces, widgets } = host.getState();
    if (target.kind === 'inactive') {
      setDeleting(target);
      return;
    }
    if (target.kind === 'widget') {
      const widget = widgets[target.id];
      if (widget && (drafts.forms.has(widget.id) || !isEmpty(drafts.latest(widget)))) setDeleting(target);
      else dispatch({ type: 'deleteWidget', id: target.id });
      return;
    }
    if (target.kind === 'group') {
      if (groups[target.id]?.tabIds.length) setDeleting(target);
      else dispatch({ type: 'deleteGroup', id: target.id, mode: 'dissolve' });
      return;
    }
    const holdsAny = (workspaces[target.id]?.inactiveTabIds.length ?? 0) > 0
      || Object.values(groups).some((g) => g.workspaceId === target.id && g.tabIds.length > 0)
      || Object.values(widgets).some((w) => w.workspaceId === target.id);
    if (holdsAny) setDeleting(target);
    else dispatch({ type: 'deleteWorkspace', id: target.id, mode: 'dissolve' });
  }, [host, dispatch, drafts]);
  const stopDeleting = useCallback(() => setDeleting(null), []);
  const setPaletteOpen = useCallback((open: boolean) => setPalette({ open, query: '' }), []);
  const openPalette = useCallback((query = '') => setPalette({ open: true, query }), []);

  const ui = useMemo<Ui>(() => ({
    frequentOpen, setFrequentOpen, settingsOpen, setSettingsOpen,
    paletteOpen: palette.open, setPaletteOpen, paletteQuery: palette.query, openPalette,
    addingWorkspace, setAddingWorkspace, renamingGroupId, setRenamingGroupId, createGroup, requestDelete,
  }), [frequentOpen, settingsOpen, palette, setPaletteOpen, openPalette, addingWorkspace, renamingGroupId, createGroup, requestDelete]);

  return (
    <UiContext value={ui}>
      {children}
      {deleting && <DeleteDialog target={deleting} onClose={stopDeleting} />}
    </UiContext>
  );
}
