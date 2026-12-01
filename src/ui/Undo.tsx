import { useEffect } from 'react';
import type { Command, Id, UndoEntry } from '../core/types';
import { useDragStore } from './dnd/dragStore';
import { isOverlayOpen, isTyping } from './shortcuts';
import { useToasts } from './Toasts';
import { useDispatch, useHost } from './useHost';

const WAIT = 8_000; // an entry that appears later is not worth a toast any more

/** Tells the undo entry a command leaves; undefined for commands that leave none. */
function entryOf(command: Command): ((entry: UndoEntry) => boolean) | undefined {
  switch (command.type) {
    case 'closeTabs': return ({ kind, tabs }) => kind === 'tabs' && tabs.some((t) => command.tabIds.includes(t.tab.id));
    case 'deleteGroup': return ({ kind, groups }) => kind === 'group' && groups[0]?.group.id === command.id;
    case 'deleteWorkspace': return ({ workspace }) => workspace?.workspace.id === command.id;
    default: return undefined;
  }
}

/** An Undo toast for what this page closes or deletes, and Ctrl+Z. What is closed in Chrome itself is in Recently closed. */
export function Undo() {
  const host = useHost();
  const dispatch = useDispatch();
  const { showUndo, dismiss } = useToasts();
  const drag = useDragStore();

  useEffect(() => {
    const waiting = new Set<{ matches: (entry: UndoEntry) => boolean; known: Set<Id>; until: number }>();
    const shown = new Map<Id, number>(); // toasts by entry
    const unsubscribeSent = host.onSent((command) => {
      const matches = entryOf(command);
      if (matches) waiting.add({ matches, known: new Set(host.getState().undo.map((e) => e.id)), until: Date.now() + WAIT });
    });
    const unsubscribe = host.subscribe(() => {
      const { undo } = host.getState();
      for (const close of waiting) {
        const entry = undo.find((e) => !close.known.has(e.id) && !shown.has(e.id) && close.matches(e));
        if (entry || Date.now() > close.until) waiting.delete(close);
        if (entry && Date.now() <= close.until) {
          shown.set(entry.id, showUndo(entry.label, () => { void dispatch({ type: 'undo', entryId: entry.id }); }));
        }
      }
      const left = new Set(undo.map((e) => e.id));
      for (const [entryId, toast] of shown) {
        if (left.has(entryId)) continue;
        dismiss(toast); // undone already
        shown.delete(entryId);
      }
    });
    return () => {
      unsubscribeSent();
      unsubscribe();
    };
  }, [host, dispatch, showUndo, dismiss]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.defaultPrevented || e.repeat || drag.item || isTyping(e) || isOverlayOpen()) return;
      if (host.getState().undo.length === 0) return;
      e.preventDefault();
      void dispatch({ type: 'undo' });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [host, dispatch, drag]);

  return null;
}
