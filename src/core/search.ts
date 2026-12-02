import { allCollapsed } from './commands/board';
import { isAllowedUrl } from './schema';
import type { AppState, Command, Link, Tab, Widget } from './types';

// A name with a dot and a top-level domain of letters, not preceded by a user ("me@example.com").
const HOST = /^(?:[\p{L}\p{N}_-]+\.)+(?:\p{L}{2,}|xn--[a-z0-9-]+)\.?(?::\d{1,5})?(?:[/?#]|$)/iu;
const LOCAL = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?(?:[/?#]|$)/i;

function addressOf(text: string): string | undefined {
  const input = text.trim();
  const isUrl = (url: string) => isAllowedUrl(url) && (!/\s/.test(url) || url.includes('://'));
  if (isUrl(input)) return input;
  if (LOCAL.test(input) && isUrl(`http://${input}`)) return `http://${input}`;
  if (HOST.test(input) && isUrl(`https://${input}`)) return `https://${input}`;
  return undefined;
}

/** The address the text stands for, else a Google search for it. */
export function resolveInput(text: string): string {
  return addressOf(text) ?? `https://www.google.com/search?q=${encodeURIComponent(text.trim())}`;
}

export interface SearchResult {
  kind: 'tab' | 'inactive' | 'link' | 'command' | 'web' | 'history' | 'pastSearch' | 'suggestion';
  id: string; // unique, and the same for the same thing
  title: string;
  subtitle: string;
  url?: string; // of a tab, a link or a history page
  switchTab?: true; // an open tab that matches strongly: "Switch to this tab"
  command: Command | { type: 'ui'; action: 'settings' | 'frequent' | 'newGroup' | 'newWorkspace' | 'collapseAll' };
}

const LIMIT = 50;
const RECENT = 8; // tabs shown for an empty query

// Numbers to compare: less is better.
const PREFIX = 0;
const WORD_START = 1;
const SUBSTRING = 2;
export const NO_MATCH = 3;
const ORDER = { open: 0, asleep: 1, ghost: 1, link: 2, inactive: 3, command: 4 };

/** Something that can be found. Its result is made only when it is. */
interface Candidate { fields: string[]; order: number; at: number; result: () => SearchResult }

/** For comparing: lower case, without diacritics. */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/đ/g, 'd');

function parts(url: string): { host: string; path: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { host: '', path: url };
  }
  const { hostname: host, pathname } = parsed;
  try {
    return { host, path: decodeURIComponent(pathname) };
  } catch {
    return { host, path: pathname };
  }
}

/** Title; host and path as one, also without the "www.". */
function fieldsOf({ title, url }: { title: string; url: string }): string[] {
  const { host, path } = parts(url);
  return [fold(title.trim()), fold(host + path), ...(host.startsWith('www.') ? [fold(host.slice(4) + path)] : [])];
}

const titleOf = ({ title, url }: Link | Tab) => title.trim() || parts(url).host || url;
const join = (...texts: (string | undefined)[]) => texts.filter(Boolean).join(' · ');

const IN_WORD = /[\p{L}\p{N}]/u;

function matchIn(field: string, text: string): number {
  let best = NO_MATCH;
  for (let at = field.indexOf(text); at >= 0; at = field.indexOf(text, at + 1)) {
    if (at === 0) return PREFIX;
    if (!IN_WORD.test(field[at - 1]!)) return WORD_START;
    best = SUBSTRING;
  }
  return best;
}

const bestOf = (fields: string[], text: string) => Math.min(...fields.map((f) => matchIn(f, text)));

/** Every word must match; the worst of them counts, unless they stand together. */
function match(fields: string[], query: string, words: string[]): number {
  const worst = Math.max(...words.map((w) => bestOf(fields, w)));
  return worst === NO_MATCH || words.length === 1 ? worst : Math.min(worst, bestOf(fields, query));
}

/** Said of what is found when there is more than one workspace. */
function workspaceName(state: AppState, id: string | undefined): string | undefined {
  return state.workspaceOrder.length > 1 ? state.workspaces[id ?? '']?.name : undefined;
}

function tabResult(state: AppState, tab: Tab): SearchResult {
  const kind = tab.status === 'inactive' ? 'inactive' : 'tab';
  const group = state.groups[tab.groupId];
  const place = kind === 'inactive' ? 'Inactive' : group && (group.title.trim() || 'Untitled');
  return {
    kind, id: `${kind}:${tab.id}`, title: titleOf(tab), url: tab.url,
    subtitle: join(parts(tab.url).host, place, workspaceName(state, group?.workspaceId)),
    command: { type: 'openTab', tabId: tab.id },
  };
}

function tabCandidates(state: AppState): Candidate[] {
  return Object.values(state.tabs).map((tab): Candidate => ({
    fields: fieldsOf(tab), order: ORDER[tab.status], at: tab.lastActiveAt, result: () => tabResult(state, tab),
  }));
}

function linkCandidates(state: AppState): Candidate[] {
  const widgets = Object.values(state.widgets).filter((w): w is Extract<Widget, { kind: 'links' }> => w.kind === 'links');
  return widgets.flatMap((widget) => widget.links.map((link): Candidate => ({
    fields: fieldsOf(link), order: ORDER.link, at: 0,
    result: () => ({
      kind: 'link', id: `link:${widget.id}:${link.id}`, title: titleOf(link), url: link.url,
      subtitle: join(parts(link.url).host, widget.title.trim(), workspaceName(state, widget.workspaceId)),
      command: { type: 'openUrl', url: link.url },
    }),
  })));
}

/** What can be done now. */
function commands(state: AppState): SearchResult[] {
  const here = state.activeWorkspaceId;
  const tabs = Object.values(state.groups).flatMap((g) => (g.workspaceId === here ? g.tabIds.map((id) => state.tabs[id]!) : []));
  const sleepable = tabs.filter((t) => t.status === 'open' && !t.active).map((t) => t.id);
  const [last] = state.undo;
  const entry = (id: string, title: string, command: SearchResult['command'], subtitle = ''): SearchResult => (
    { kind: 'command', id: `command:${id}`, title, subtitle, command }
  );
  return [
    entry('settings', 'Settings', { type: 'ui', action: 'settings' }),
    entry('frequent', 'Toggle Frequent', { type: 'ui', action: 'frequent' }),
    entry('newGroup', 'New group', { type: 'ui', action: 'newGroup' }),
    entry('newWorkspace', 'New workspace', { type: 'ui', action: 'newWorkspace' }),
    entry('collapseAll', allCollapsed(state, here) ? 'Expand all' : 'Collapse all', { type: 'ui', action: 'collapseAll' }),
    ...(sleepable.length > 0 ? [entry('sleep', 'Sleep all tabs of this workspace', { type: 'sleepTabs', tabIds: sleepable })] : []),
    ...(tabs.length > 0 ? [entry('stash', 'Move this workspace to Inactive', { type: 'stashWorkspace', id: here })] : []),
    ...(last ? [entry('undo', 'Undo last close', { type: 'undo' }, last.label)] : []),
    ...state.workspaceOrder.filter((id) => id !== here).map((id) => (
      entry(`workspace:${id}`, `Switch to ${state.workspaces[id]!.name}`, { type: 'selectWorkspace', id })
    )),
  ];
}

/** "Search Google for …", or "Open <address>" when the query is one. */
export function webResult(query: string): SearchResult {
  let title = 'Search Google';
  if (addressOf(query) !== undefined) title = `Open ${query}`;
  else if (query !== '') title = `Search Google for “${query}”`;
  return { kind: 'web', id: 'web', title, subtitle: '', command: { type: 'openUrl', url: resolveInput(query) } };
}

/** For matching: folded, trimmed, one space between words. */
export const textOf = (query: string) => fold(query).trim().replace(/\s+/g, ' ');

/** How well the query finds a title and address (`NO_MATCH` when it does not), the way search() ranks: less is better. */
export function rankOf(query: string, item: { title: string; url: string }): number {
  const text = textOf(query);
  return text === '' ? NO_MATCH : match(fieldsOf(item), text, text.split(' '));
}

/** The query starts the title or the address (with or without scheme and "www."), or every word of it starts a title word. */
function isStrong(text: string, item: { title: string; url: string }): boolean {
  const fields = [...fieldsOf(item), fold(item.url)];
  return fields.some((f) => f.startsWith(text)) || text.split(' ').every((w) => matchIn(fields[0]!, w) <= WORD_START);
}

/** Open, asleep and ghost tabs the query finds strongly, the best first, at most `max`; marked `switchTab`. */
export function strongTabs(state: AppState, query: string, max: number): SearchResult[] {
  const text = textOf(query);
  if (text === '') return [];
  return Object.values(state.tabs)
    .filter((tab) => tab.status !== 'inactive' && isStrong(text, tab))
    .map((tab) => ({ tab, rank: match(fieldsOf(tab), text, text.split(' ')) }))
    .sort(({ tab: a, rank }, { tab: b, rank: other }) => (
      rank - other || ORDER[a.status] - ORDER[b.status] || b.lastActiveAt - a.lastActiveAt || compare(fold(a.title), fold(b.title))
    ))
    .slice(0, max)
    .map(({ tab }) => ({ ...tabResult(state, tab), switchTab: true as const }));
}

const compare = (a: string | undefined, b: string | undefined) => (a === b ? 0 : (a ?? '') < (b ?? '') ? -1 : 1);

/**
 * What the query finds in all workspaces, the best first and at most `limit`; the last result is always the web's.
 * Without a query: the recent tabs, and what can be done. Pure.
 */
export function search(state: AppState, query: string, limit = LIMIT): SearchResult[] {
  const text = textOf(query);
  const web = webResult(query.trim());
  const actions = commands(state);
  const room = Math.max(0, limit - 1);
  if (text === '') {
    const recent = tabCandidates(state).filter((c) => c.order !== ORDER.inactive).sort((a, b) => b.at - a.at).slice(0, RECENT);
    return [...recent.map((c) => c.result()), ...actions].slice(0, room).concat(web);
  }
  const words = text.split(' ');
  const candidates = [
    ...tabCandidates(state), ...linkCandidates(state),
    ...actions.map((action): Candidate => ({ fields: [fold(action.title)], order: ORDER.command, at: 0, result: () => action })),
  ];
  return candidates
    .map((candidate) => ({ candidate, rank: match(candidate.fields, text, words) }))
    .filter(({ rank }) => rank !== NO_MATCH)
    .sort(({ candidate: a, rank }, { candidate: b, rank: other }) => (
      rank - other || a.order - b.order || b.at - a.at || compare(a.fields[0], b.fields[0])
    ))
    .slice(0, room)
    .map(({ candidate }) => candidate.result())
    .concat(web);
}
