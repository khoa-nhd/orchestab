import { isAllowedUrl } from './schema';
import { NO_MATCH, rankOf, search, strongTabs, textOf, webResult, type SearchResult } from './search';
import type { AppState, Widget } from './types';

/** A page from Chrome's history. */
export interface HistoryPage { url: string; title: string; visitCount: number; lastVisitTime: number }
/** What arrives later than app state: history pages, past Google searches (most recent first) and Google's suggestions. */
export interface Remote { pages: HistoryPage[]; searches: string[]; google: string[] }

// Most rows of each section.
const STRONG = 3;
const GOOGLE = 4;
const SEARCHES = 3;
const PAGES = 5;

/** For comparing addresses: without scheme, "www.", default port, trailing "/" and "#hash"; the host in lower case. */
export function normalizeUrl(url: string): string {
  try {
    const { host, pathname, search } = new URL(url);
    if (host !== '') return host.replace(/^www\./, '') + pathname.replace(/\/$/, '') + search;
  } catch { /* not an address: compare its text */ }
  const [, host = '', rest = ''] = /^(?:[a-z][a-z\d+.-]*:(?:\/\/)?)?([^/?#]*)([^#]*)/i.exec(url) ?? [];
  return (host.toLowerCase().replace(/^www\./, '') + rest).replace(/\/$/, '');
}

const GOOGLE_HOST = /^(?:www\.)?google\.(?:[a-z]{2,3}|com?\.[a-z]{2})$/; // google.com, google.de, google.com.vn, google.co.uk

/** What was searched for, when the address is a Google search (google.<tld>[.<tld>]/search?q=…). */
export function searchTermOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || !GOOGLE_HOST.test(parsed.hostname) || parsed.pathname !== '/search') return undefined;
    return parsed.searchParams.get('q')?.trim() || undefined;
  } catch {
    return undefined;
  }
}

const googleSearch = (text: string): SearchResult['command'] => (
  { type: 'openUrl', url: `https://www.google.com/search?q=${encodeURIComponent(text)}` }
);

/** Texts to search for: trimmed, each once (also against `seen`), never the query itself. */
function texts(list: string[], seen: Set<string>, max: number, keep: (text: string) => boolean = () => true): string[] {
  const found: string[] = [];
  for (const raw of list) {
    const text = raw.trim();
    const key = textOf(text);
    if (found.length === max) break;
    if (text === '' || seen.has(key) || !keep(text)) continue;
    seen.add(key);
    found.push(text);
  }
  return found;
}

/** Only web pages come from history: never chrome:, file:, javascript: or extension pages. */
const isWeb = (url: string) => /^https?:\/\//i.test(url) && isAllowedUrl(url);

/** History pages the query finds that are not open tabs or Frequent links: the best match, then the most visited, then the latest. */
function historyRows(state: AppState, query: string, pages: HistoryPage[]): SearchResult[] {
  const links = Object.values(state.widgets).flatMap((w: Widget) => (w.kind === 'links' ? w.links : []));
  const open = Object.values(state.tabs).filter((t) => t.status !== 'inactive'); // an Inactive tab does not hide its page
  const known = new Set([...open, ...links].map((x) => normalizeUrl(x.url)));
  const ranked = pages
    .filter((p) => isWeb(p.url) && searchTermOf(p.url) === undefined)
    .map((p) => ({ p, rank: rankOf(query, p) }))
    .filter(({ rank }) => rank !== NO_MATCH)
    .sort(({ p: a, rank }, { p: b, rank: other }) => rank - other || b.visitCount - a.visitCount || b.lastVisitTime - a.lastVisitTime);
  const rows: SearchResult[] = [];
  for (const { p } of ranked) {
    const key = normalizeUrl(p.url);
    if (known.has(key)) continue;
    known.add(key);
    const host = new URL(p.url).hostname.replace(/^www\./, ''); // allowed addresses parse
    rows.push({
      kind: 'history', id: `history:${key}`, title: p.title.trim() || host, subtitle: host, url: p.url,
      command: { type: 'openUrl', url: p.url },
    });
    if (rows.length === PAGES) break;
  }
  return rows;
}

/**
 * Results for the query in sections: open tabs it finds strongly, the web row, Google's suggestions, past searches,
 * history pages, then the rest of search(). At most `limit`, cut from the end. Without a query: search()'s. Pure.
 */
export function suggest(state: AppState, query: string, remote: Remote | undefined, limit: number): SearchResult[] {
  if (query.trim() === '') return search(state, '', limit);
  const strong = strongTabs(state, query, STRONG);
  const shown = new Set(strong.map((r) => r.id));
  const seen = new Set([textOf(query)]);
  const google = texts(remote?.google ?? [], seen, GOOGLE).map((text): SearchResult => (
    { kind: 'suggestion', id: `suggestion:${text}`, title: text, subtitle: '', command: googleSearch(text) }
  ));
  const searches = texts(remote?.searches ?? [], seen, SEARCHES, (text) => rankOf(query, { title: text, url: '' }) !== NO_MATCH)
    .map((text): SearchResult => ({ kind: 'pastSearch', id: `pastSearch:${text}`, title: text, subtitle: '', command: googleSearch(text) }));
  const rest = search(state, query, limit + STRONG + 1).filter((r) => r.kind !== 'web' && !shown.has(r.id));
  // Like Chrome's omnibox: a page whose address starts with the typed text comes first (it is what gets completed),
  // then the open tabs, then the search.
  const pages = historyRows(state, query, remote?.pages ?? []);
  const links = pages.filter((p) => completing(query, p.url!) !== undefined);
  const otherPages = pages.filter((p) => !links.includes(p));
  return [...links, ...strong, webResult(query.trim()), ...google, ...searches, ...otherPages, ...rest]
    .slice(0, limit);
}

/** The typed text compared with an address: from its scheme when the text has one, else also without scheme and "www.". */
function completing(typed: string, url: string): string | undefined {
  const text = typed.toLowerCase();
  const bare = url.replace(/^https?:\/\//i, '');
  const forms = /^[a-z][a-z\d+.-]*:/i.test(typed) ? [url] : [bare.replace(/^www\./i, ''), bare];
  const form = forms.find((f) => f.toLowerCase().startsWith(text));
  return form?.slice(text.length);
}

/**
 * The inline completion: the first strong open tab or history page whose address starts with the typed text, and the rest
 * of it. None when that address is exactly the typed text: there is nothing to fill in.
 */
export function completionFor(typed: string, results: SearchResult[]): { resultId: string; rest: string } | undefined {
  if (typed === '') return undefined;
  for (const result of results) {
    if (result.url === undefined || !(result.switchTab || result.kind === 'history')) continue;
    const rest = completing(typed, result.url);
    if (rest !== undefined) return rest === '' ? undefined : { resultId: result.id, rest };
  }
  return undefined;
}
