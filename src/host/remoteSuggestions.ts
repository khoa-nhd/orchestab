import { fold, textOf } from '../core/search';
import { searchTermOf, type HistoryPage, type Remote } from '../core/suggest';

type HistoryQuery = { text: string; maxResults: number; startTime: number };
export interface RemoteDeps {
  history: (query: HistoryQuery) => Promise<chrome.history.HistoryItem[]>;
  fetch: typeof fetch;
}

const GOOGLE_URL = 'https://suggestqueries.google.com/complete/search';

/** Past Google searches (de-duplicated, most recent first) and the other web pages of the history items. */
function split(items: chrome.history.HistoryItem[], query: string): Pick<Remote, 'pages' | 'searches'> {
  const words = textOf(query).split(' ');
  const pages: HistoryPage[] = [];
  const found: { term: string; at: number }[] = [];
  for (const { url = '', title, visitCount, lastVisitTime } of items) {
    const term = searchTermOf(url);
    if (term !== undefined) found.push({ term, at: lastVisitTime ?? 0 });
    else if (/^https?:\/\//i.test(url)) pages.push({ url, title: title ?? '', visitCount: visitCount ?? 0, lastVisitTime: lastVisitTime ?? 0 });
  }
  const seen = new Set<string>();
  const searches = found
    .sort((a, b) => b.at - a.at)
    .filter(({ term }) => {
      const key = textOf(term);
      if (seen.has(key) || !words.every((w) => fold(term).includes(w))) return false;
      seen.add(key);
      return true;
    })
    .map(({ term }) => term);
  return { pages, searches };
}

/**
 * History pages, past Google searches and (when asked) Google's suggestions for the query, looked up in parallel.
 * A part that fails is empty; only an aborted signal rejects, with an AbortError.
 */
export async function fetchRemote(query: string, options: { google: boolean; signal: AbortSignal }, deps: RemoteDeps): Promise<Remote> {
  const { signal } = options;
  const history = deps.history({ text: query, maxResults: 100, startTime: 0 }).then((items) => split(items, query), () => ({ pages: [], searches: [] }));
  const google = options.google && query.trim() !== ''
    ? deps.fetch(`${GOOGLE_URL}?client=chrome&ie=UTF-8&oe=UTF-8&q=${encodeURIComponent(query)}`, { signal })
      .then((response) => response.json() as Promise<unknown>)
      .then((json) => (Array.isArray(json) && Array.isArray(json[1]) ? json[1].filter((s): s is string => typeof s === 'string') : []))
      .catch(() => [] as string[])
    : Promise.resolve([] as string[]);
  const [{ pages, searches }, suggestions] = await Promise.all([history, google]);
  if (signal.aborted) throw new DOMException('The request was aborted', 'AbortError');
  return { pages, searches, google: suggestions };
}
