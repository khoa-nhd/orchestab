import { DEFAULT_VIEW } from '../defaults';
import { HIDDEN_PAGE, isAllowedUrl, isHiddenPage, widgetSchema } from '../schema';
import type { AppState, Command, Ctx, Effect, Id, Link, Widget } from '../types';
import { addPanel, clampIndex, panelAllowedOn, removePanel, sameValue } from './board';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;
type LinksWidget = Extract<Widget, { kind: 'links' }>;

const DEFAULT_TITLES: Record<Widget['kind'], string> = { links: 'Links', note: 'Note', todo: 'To-do' };

function linksWidget(s: AppState, id: Id): LinksWidget | undefined {
  const w = s.widgets[id];
  return w?.kind === 'links' ? w : undefined;
}

/** Commands come from messages and files: their lists may hold anything. */
function objectsIn<T extends object>(list: T[]): T[] {
  return Array.isArray(list) ? list.filter((x) => typeof x === 'object' && x !== null) : [];
}

function makeLinks(ctx: Ctx, input: { url: string; title: string }[]): Link[] {
  return objectsIn(input)
    .filter((l) => typeof l.url === 'string' && isAllowedUrl(l.url))
    .map((l) => ({ id: ctx.newId(), url: l.url, title: (typeof l.title === 'string' && l.title.trim()) || l.url }));
}

function newLinksWidget(s: AppState, workspaceId: Id, title: string, links: Link[], ctx: Ctx): LinksWidget {
  const id = ctx.newId();
  const w: LinksWidget = { id, workspaceId, title, collapsed: false, kind: 'links', links, view: { ...DEFAULT_VIEW } };
  s.widgets[id] = w;
  addPanel(s.workspaces[workspaceId]!, 'frequent', { kind: 'links', id });
  return w;
}

export function createWidget(s: AppState, c: Cmd<'createWidget'>, ctx: Ctx): boolean {
  const ws = s.workspaces[c.workspaceId];
  if (!ws || !panelAllowedOn(c.kind, c.board)) return false;
  const id = ctx.newId();
  const base = { id, workspaceId: ws.id, title: DEFAULT_TITLES[c.kind], collapsed: false };
  s.widgets[id] = c.kind === 'links' ? { ...base, kind: 'links', links: [], view: { ...DEFAULT_VIEW } }
    : c.kind === 'note' ? { ...base, kind: 'note', text: '' } : { ...base, kind: 'todo', items: [] };
  addPanel(ws, c.board, { kind: c.kind, id });
  return true;
}

export function updateWidget(s: AppState, c: Cmd<'updateWidget'>): boolean {
  const w = s.widgets[c.id];
  if (!w) return false;
  const patch: Record<string, unknown> = { ...c.patch };
  delete patch.id;
  delete patch.kind;
  delete patch.workspaceId;
  if (w.kind === 'links' && Array.isArray(patch.links)) {
    patch.links = patch.links.filter((l: unknown) => {
      const url = (l as { url?: unknown } | null)?.url;
      return typeof url !== 'string' || isAllowedUrl(url);
    });
  }
  const parsed = widgetSchema.safeParse({ ...w, ...patch });
  if (!parsed.success || sameValue(parsed.data, w)) return false;
  s.widgets[c.id] = parsed.data;
  return true;
}

export function deleteWidget(s: AppState, c: Cmd<'deleteWidget'>): boolean {
  const w = s.widgets[c.id];
  if (!w) return false;
  const ws = s.workspaces[w.workspaceId];
  if (ws) removePanel(ws, { kind: w.kind, id: w.id });
  delete s.widgets[c.id];
  return true;
}

export function addLinks(s: AppState, c: Cmd<'addLinks'>, ctx: Ctx, effects: Effect[]): boolean {
  const w = linksWidget(s, c.widgetId);
  if (!w) return false;
  const all = makeLinks(ctx, c.links);
  const links = all.filter((l) => !isHiddenPage(l.url));
  if (links.length < all.length) effects.push({ type: 'notice', message: HIDDEN_PAGE });
  if (links.length === 0) return false;
  w.links.splice(clampIndex(c.index, w.links.length), 0, ...links);
  return true;
}

export function pinTabs(s: AppState, c: Cmd<'pinTabs'>, ctx: Ctx): boolean {
  const ws = s.workspaces[c.workspaceId];
  if (!ws) return false;
  const first = ws.boards.frequent.flat().find((p) => p.kind === 'links' && linksWidget(s, p.id));
  const target = first && linksWidget(s, first.id);
  const pinned = new Set(target?.links.map((l) => l.url));
  const input = c.tabIds.flatMap((id) => {
    const t = s.tabs[id];
    if (!t || pinned.has(t.url)) return [];
    pinned.add(t.url);
    return [{ url: t.url, title: t.title }];
  });
  const links = makeLinks(ctx, input);
  if (links.length === 0) return false;
  if (target) target.links.push(...links);
  else newLinksWidget(s, ws.id, 'Links', links, ctx);
  return true;
}

export function moveLink(s: AppState, c: Cmd<'moveLink'>): boolean {
  const from = linksWidget(s, c.fromWidgetId);
  const to = linksWidget(s, c.toWidgetId);
  const at = from?.links.findIndex((l) => l.id === c.linkId) ?? -1;
  if (!from || !to || at < 0) return false;
  let index = clampIndex(c.index, to.links.length);
  if (from === to) {
    if (at < index) index--;
    if (at === index) return false;
  }
  const [link] = from.links.splice(at, 1);
  to.links.splice(index, 0, link!);
  return true;
}

export function deleteLink(s: AppState, c: Cmd<'deleteLink'>): boolean {
  const w = linksWidget(s, c.widgetId);
  const at = w?.links.findIndex((l) => l.id === c.linkId) ?? -1;
  if (!w || at < 0) return false;
  w.links.splice(at, 1);
  return true;
}

export function importBookmarks(s: AppState, c: Cmd<'importBookmarks'>, ctx: Ctx): boolean {
  const ws = s.workspaces[c.workspaceId];
  if (!ws) return false;
  let changed = false;
  for (const folder of objectsIn(c.folders)) {
    const links = makeLinks(ctx, folder.links);
    if (links.length === 0) continue;
    newLinksWidget(s, ws.id, (typeof folder.title === 'string' && folder.title.trim()) || 'Bookmarks', links, ctx);
    changed = true;
  }
  return changed;
}
