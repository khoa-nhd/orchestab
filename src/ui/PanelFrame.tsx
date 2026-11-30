import { ChevronRight } from 'lucide-react';
import { useId, type MouseEvent, type ReactNode } from 'react';
import type { GroupColor, PanelRef } from '../core/types';
import { InlineInput } from './InlineInput';

interface Props {
  panel: PanelRef;
  title: string;
  /** Buttons at the right end of the header. */
  actions?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  color?: GroupColor;
  /** Replaces the chevron's neighbour: a group's color dot. */
  lead?: ReactNode;
  /** Beside the title: a count, for example. */
  aside?: ReactNode;
  /** Present when the title can be edited in place. */
  rename?: { label: string; value: string; active: boolean; start: () => void; stop: () => void; submit: (text: string) => void };
  onContextMenu?: (e: MouseEvent<HTMLElement>) => void;
  children: ReactNode;
}

/** The frame that every group and widget sits in. */
export function PanelFrame({ panel, title, actions, collapsed, onToggle, color, lead, aside, rename, onContextMenu, children }: Props) {
  const titleId = useId();
  const bodyId = useId();
  return (
    <section
      className="panel" data-panel={`${panel.kind}:${panel.id}`} data-color={color} data-collapsed={collapsed || undefined}
      aria-labelledby={titleId} onContextMenu={onContextMenu}
    >
      <header className="panel-header">
        <button
          className="icon-button panel-toggle" aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${title}`}
          aria-expanded={!collapsed} aria-controls={bodyId} onClick={onToggle}
        >
          <ChevronRight size={14} />
        </button>
        {lead}
        {rename?.active
          ? <InlineInput className="panel-rename" label={rename.label} initial={rename.value} onBlur="submit" submit={rename.submit} close={rename.stop} />
          : <h2 className="panel-title" id={titleId} title={title} onDoubleClick={rename?.start}>{title}</h2>}
        {aside}
        <span className="spacer" />
        {actions && <div className="panel-actions">{actions}</div>}
      </header>
      <div className="panel-body" id={bodyId} hidden={collapsed}>{!collapsed && children}</div>
    </section>
  );
}
