import { DragOverlay, type Modifier } from '@dnd-kit/core';
import { Archive } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Favicon } from '../Favicon';
import { placeOn, useDragged, useDragStore, useDropTarget, usePlacement } from './dragStore';
import { besidePointer, inside } from './insertion';

const placeCard: Modifier = ({ activatorEvent, activeNodeRect, overlayNodeRect, transform }) => {
  if (!activeNodeRect || !activatorEvent) return transform;
  const card = overlayNodeRect ?? { width: 0, height: 0 };
  const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
  const { left, top } = activeNodeRect; // the transform counts from here
  const place = 'clientX' in activatorEvent
    ? besidePointer({ x: (activatorEvent as PointerEvent).clientX + transform.x, y: (activatorEvent as PointerEvent).clientY + transform.y }, card, view)
    : inside({ x: left + transform.x, y: top + transform.y }, card, view);
  return { ...transform, x: place.x - left, y: place.y - top };
};
const MODIFIERS = [placeCard];
const STYLE = { pointerEvents: 'none' } as const;

/** What is drawn above the page while something is dragged. */
export function DragLayer() {
  const item = useDragged();
  const { card } = useDragStore();
  return createPortal(
    <>
      {item && <DropMark />}
      {item?.kind === 'tabs' && <InactiveZone />}
      <DragOverlay dropAnimation={null} modifiers={MODIFIERS} style={STYLE} zIndex={60} className="drag-overlay">
        {card && (
          <div className="drag-card" data-testid="drag-card" data-color={card.color}>
            {card.color && <span className="dot" />}
            {card.url !== undefined && <Favicon url={card.url} title={card.title} large={false} />}
            <span className="drag-title">{card.title}</span>
            {card.count > 1 && <span className="drag-count">{card.count}</span>}
          </div>
        )}
      </DragOverlay>
    </>,
    document.body,
  );
}

function DropMark() {
  const mark = usePlacement()?.mark;
  if (!mark) return null;
  return (
    <div className="drop-mark" data-kind={mark.kind} data-upright={mark.box.height > mark.box.width || undefined} style={mark.box}>
      {mark.label && <span className="drop-label">{mark.label}</span>}
    </div>
  );
}

/** Stands in for the Inactive drawer. */
function InactiveZone() {
  const ref = useDropTarget((_point, item, hit) => (
    item.kind === 'tabs' ? placeOn({ kind: 'inactive' }, hit.closest('.inactive-zone')!) : null
  ));
  return (
    <div ref={ref} className="inactive-zone" data-testid="inactive-zone">
      <Archive size={14} aria-hidden="true" /><span>Move to Inactive</span>
    </div>
  );
}
