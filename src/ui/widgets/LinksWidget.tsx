import { LayoutList, Plus } from 'lucide-react';
import { memo, useCallback, useLayoutEffect, useRef } from 'react';
import { sameValue } from '../../core/commands/board';
import type { Id, Link, View, Widget } from '../../core/types';
import { useDispatch, useHost, useSave } from '../useHost';
import { ViewMenu, viewItems } from '../ViewMenu';
import { useDrafts, useLinkForms } from './Drafts';
import { LinkForm } from './LinkForm';
import type { FormDraft } from './linkForms';
import { LinkTile } from './LinkTile';
import { WidgetFrame } from './WidgetFrame';

type Links = Extract<Widget, { kind: 'links' }>;

/** Compared by value, like the groups. */
export const LinksWidget = memo(function LinksWidget({ widget }: { widget: Links }) {
  const { id, title, links, view, collapsed } = widget;
  const host = useHost();
  const dispatch = useDispatch();
  const save = useSave();
  const { forms } = useDrafts();
  const open = [...useLinkForms().values()].filter((f) => f.widgetId === id);
  const addButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const update = (patch: Partial<Pick<Links, 'collapsed' | 'view'>>) => dispatch({ type: 'updateWidget', id, patch });
  const setView = (next: View) => update({ view: next });

  // A form that closes gives the focus to its link, unless it has gone elsewhere.
  const last = useRef(open);
  useLayoutEffect(() => {
    const closed = last.current.find((was) => !open.some((f) => f.key === was.key));
    last.current = open;
    if (!closed || (document.activeElement !== document.body && document.activeElement !== null)) return;
    const tile = closed.linkId === null ? null : body.current?.querySelector<HTMLElement>(`[data-link-id="${CSS.escape(closed.linkId)}"]`);
    (tile ?? addButton.current)?.focus();
  });

  const add = () => {
    if (collapsed) update({ collapsed: false });
    forms.open(id, null, { url: '', title: '' });
  };
  const edit = useCallback((linkId: Id) => {
    const now = host.getState().widgets[id];
    const link = now?.kind === 'links' ? now.links.find((l) => l.id === linkId) : undefined;
    if (link) forms.open(id, linkId, { url: link.url, title: link.title });
  }, [host, forms, id]);

  /** A link that is gone by now is added again: what was written is not lost. */
  const submit = ({ linkId }: FormDraft) => (next: Omit<Link, 'id'>): Promise<boolean> => {
    const now = host.getState().widgets[id]; // links may have been added since the last render
    const known = now?.kind === 'links' ? now.links : [];
    if (!known.some((l) => l.id === linkId)) return save({ type: 'addLinks', widgetId: id, links: [next], index: known.length });
    return save({ type: 'updateWidget', id, patch: { links: known.map((l) => (l.id === linkId ? { ...l, ...next } : l)) } });
  };
  const formOf = (linkId: Id) => open.find((f) => f.linkId === linkId);
  const others = open.filter((f) => !links.some((l) => l.id === f.linkId)); // for new links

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
            {links.map((link) => {
              const form = formOf(link.id);
              return form
                ? <li key={link.id} className="link-editing"><LinkForm form={form} submit={submit(form)} /></li>
                : <LinkTile key={link.id} link={link} widgetId={id} layout={view.layout} size={view.size} edit={edit} />;
            })}
          </ul>
        )}
        {others.map((form) => <LinkForm key={form.key} form={form} submit={submit(form)} />)}
        {links.length === 0 && others.length === 0 && (
          <p className="panel-empty">
            No links yet.
            <button className="link-button" onClick={add}>Add a link</button>
          </p>
        )}
      </div>
    </WidgetFrame>
  );
}, sameValue);
