import { LayoutList, Plus } from 'lucide-react';
import { memo, useLayoutEffect, useRef, useState } from 'react';
import { sameValue } from '../../core/commands/board';
import type { Id, Link, View, Widget } from '../../core/types';
import { useDispatch, useHost } from '../useHost';
import { ViewMenu, viewItems } from '../ViewMenu';
import { LinkForm } from './LinkForm';
import { LinkTile } from './LinkTile';
import { WidgetFrame } from './WidgetFrame';

type Links = Extract<Widget, { kind: 'links' }>;
const NEW = Symbol('new link');

/** Compared by value, like the groups. */
export const LinksWidget = memo(function LinksWidget({ widget }: { widget: Links }) {
  const { id, title, links, view, collapsed } = widget;
  const host = useHost();
  const dispatch = useDispatch();
  const [editing, setEditing] = useState<Id | typeof NEW | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const last = useRef(editing);
  const update = (patch: Partial<Pick<Links, 'collapsed' | 'view' | 'links'>>) => dispatch({ type: 'updateWidget', id, patch });
  const setView = (next: View) => update({ view: next });

  // The form gives the focus back, unless it has gone elsewhere.
  useLayoutEffect(() => {
    const was = last.current;
    last.current = editing;
    if (was === null || editing !== null || (document.activeElement !== document.body && document.activeElement !== null)) return;
    const tile = was === NEW ? null : body.current?.querySelector<HTMLElement>(`[data-link-id="${CSS.escape(was)}"]`);
    (tile ?? addButton.current)?.focus();
  }, [editing]);

  const add = () => {
    if (collapsed) update({ collapsed: false });
    setEditing(NEW);
  };
  const change = (linkId: Id, next: Omit<Link, 'id'>) => {
    const now = host.getState().widgets[id]; // links may have been added since the last render
    if (now?.kind === 'links') update({ links: now.links.map((l) => (l.id === linkId ? { ...l, ...next } : l)) });
  };
  const stop = () => setEditing(null);

  return (
    <WidgetFrame
      widget={widget}
      aside={<span className="panel-count" title={`${links.length} ${links.length === 1 ? 'link' : 'links'}`}>{links.length}</span>}
      actions={(
        <>
          <button ref={addButton} className="icon-button" aria-label={`Add a link to ${title}`} title="Add a link" onClick={add}><Plus size={14} /></button>
          <ViewMenu title={title} view={view} change={setView} />
        </>
      )}
      items={[{ label: 'View', icon: LayoutList, submenu: viewItems(view, setView) }]}
    >
      <div ref={body}>
        {links.length > 0 && (
          <ul className="tiles" data-layout={view.layout} data-size={view.size}>
            {links.map((link) => (editing === link.id
              ? (
                <li key={link.id} className="link-editing">
                  <LinkForm label="Edit link" widgetId={id} link={link} submit={(next) => change(link.id, next)} close={stop} />
                </li>
              )
              : <LinkTile key={link.id} link={link} widgetId={id} layout={view.layout} size={view.size} edit={setEditing} />))}
          </ul>
        )}
        {editing === NEW && (
          <LinkForm
            label="Add a link" widgetId={id} close={stop}
            submit={(link) => dispatch({ type: 'addLinks', widgetId: id, links: [link], index: links.length })}
          />
        )}
        {links.length === 0 && editing !== NEW && (
          <p className="panel-empty">
            No links yet.
            <button className="link-button" onClick={add}>Add a link</button>
          </p>
        )}
      </div>
    </WidgetFrame>
  );
}, sameValue);
