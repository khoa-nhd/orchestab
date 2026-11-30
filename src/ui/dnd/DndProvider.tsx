import { DndContext, PointerSensor, useDraggable, useSensor, useSensors } from '@dnd-kit/core';
import { useEffect, useMemo, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useDispatch, useDrop, useHost } from '../useHost';
import { useUi } from '../useUi';
import { useDrafts } from '../widgets/Drafts';
import { DragController } from './dragController';
import { DragLayer } from './DragLayer';
import { DragContext } from './dragStore';
import { tileKeyboardSensor } from './TileKeyboardSensor';
import { useSelectionStore } from './useSelection';

const POINTER = { activationConstraint: { distance: 6 } };
const KEYS = { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] };
/** The topmost and lowest fifth of the window scroll it, faster towards the edge: the Inactive bar lies there too. */
const AUTO_SCROLL = { layoutShiftCompensation: false, threshold: { x: 0.05, y: 0.2 } };
const INSTRUCTIONS = {
  draggable: 'To move a tab, press Space, choose a place with the arrow keys and press Space again. Escape cancels.',
};

/**
 * Dragging, for all that is inside. One draggable stands for whatever was pressed on: a hook of dnd-kit in each of
 * 400 tiles would render all of them whenever a drag starts or goes over something else.
 */
export function DndProvider({ children }: { children: ReactNode }) {
  const host = useHost();
  const dispatch = useDispatch();
  const drop = useDrop();
  const selection = useSelectionStore();
  const { setFrequentOpen } = useUi();
  const controller = useMemo(
    () => new DragController(
      host, selection, drop, dispatch, () => document.querySelector('[data-board="tabs"]'), () => setFrequentOpen(true),
    ),
    [host, selection, drop, dispatch, setFrequentOpen],
  );
  const keyboard = useMemo(() => ({
    keyboardCodes: KEYS, coordinateGetter: (e: globalThis.KeyboardEvent) => controller.step(e),
  }), [controller]);
  const accessibility = useMemo(() => ({
    announcements: controller.announcements, screenReaderInstructions: INSTRUCTIONS, restoreFocus: false,
  }), [controller]);
  const sensors = useSensors(useSensor(PointerSensor, POINTER), useSensor(tileKeyboardSensor, keyboard));
  const { store } = controller;
  const { flush } = useDrafts();

  useEffect(() => {
    const root = document.documentElement;
    const unsubscribe = store.subscribeItem(() => {
      if (store.item) flush(); // a widget that is dropped elsewhere is a new element
      if (store.item) root.dataset.dragging = store.item.kind;
      else delete root.dataset.dragging;
    });
    // Menus, dialogs, fields and drags come first: they handle Escape before it gets here.
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !store.item) selection.clear();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      unsubscribe();
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [store, selection, flush]);

  return (
    <DragContext value={store}>
      <DndContext
        id="drag-help" sensors={sensors} autoScroll={AUTO_SCROLL} accessibility={accessibility}
        onDragStart={() => controller.start()} onDragEnd={() => controller.end()} onDragCancel={() => controller.cancel()}
      >
        <DragArea controller={controller}>{children}</DragArea>
        <DragLayer />
      </DndContext>
    </DragContext>
  );
}

function DragArea({ controller, children }: { controller: DragController; children: ReactNode }) {
  const { listeners, setNodeRef } = useDraggable({ id: 'dragged' });
  const press = (name: 'onPointerDown' | 'onKeyDown') => (e: PointerEvent | KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (name === 'onKeyDown' ? (e as KeyboardEvent).code !== 'Space' : (e as PointerEvent).button !== 0) return;
    const node = controller.press(e.nativeEvent);
    if (!node) return;
    setNodeRef(node);
    listeners?.[name]?.(e);
  };
  return <div className="drag-area" onPointerDown={press('onPointerDown')} onKeyDown={press('onKeyDown')}>{children}</div>;
}
