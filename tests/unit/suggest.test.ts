import { describe, expect, it } from 'vitest';
import { search, type SearchResult } from '../../src/core/search';
import { completionFor, normalizeUrl, searchTermOf, suggest, type HistoryPage, type Remote } from '../../src/core/suggest';
import type { AppState, Tab } from '../../src/core/types';
import { addLinks, addTab, baseState } from '../ui/fakeHost';

const page = (url: string, title = '', visitCount = 1, lastVisitTime = 0): HistoryPage => ({ url, title, visitCount, lastVisitTime });
const kinds = (results: SearchResult[]) => results.map((r) => (r.switchTab ? 'tab(switchTab)' : r.kind));
const ids = (results: SearchResult[]) => results.map((r) => r.id);
const of = (results: SearchResult[], kind: SearchResult['kind']) => results.filter((r) => r.kind === kind);
const titles = (results: SearchResult[]) => results.map((r) => r.title);
const tab = (s: AppState, id: string, title: string, url: string, patch: Partial<Tab> = {}) => addTab(s, 'u1', id, { title, url, ...patch });

function world(): { state: AppState; remote: Remote } {
  const state = baseState();
  tab(state, 'gem', 'Kịch bản Gemini', 'https://gemini.google.com/app/1');
  const links = addLinks(state, 'l', ['gh']);
  links.links[0] = { id: 'gh', title: 'GitHub', url: 'https://github.com/' };
  const remote: Remote = {
    google: ['gemini', 'gemini neon', 'ge', 'genshin', 'gecko', 'gemma'],
    searches: ['gemini hack user', 'gemini neon'],
    pages: [
      page('https://gemini.google.com/app/1', 'Gemini', 40, 9),
      page('https://www.genius.com/x', 'Haha, Hi Lyrics', 3, 5),
      page('chrome://settings', 'Settings general', 99, 9),
      page('https://github.com', 'GitHub general', 50, 9),
    ],
  };
  return { state, remote };
}

describe('sections', () => {
  it('orders sections: links whose address starts with the text, strong tabs, Google Search row, Google suggestions, past searches, other history pages, the rest', () => {
    const { state, remote } = world();
    const results = suggest(state, 'ge', remote, 50);
    expect(kinds(results)).toEqual([
      'history', 'tab(switchTab)', 'web', 'suggestion', 'suggestion', 'suggestion', 'suggestion', 'pastSearch',
    ]);
    expect(results[0]).toMatchObject({ id: 'history:genius.com/x', url: 'https://www.genius.com/x' });
    expect(results[1]).toMatchObject({ id: 'tab:gem', url: 'https://gemini.google.com/app/1', command: { type: 'openTab', tabId: 'gem' } });
    expect(results[2]).toMatchObject({ id: 'web', title: 'Search Google for “ge”' });
    expect(titles(of(results, 'suggestion'))).toEqual(['gemini', 'gemini neon', 'genshin', 'gecko']);
    expect(of(results, 'suggestion')[0]!.command).toEqual({ type: 'openUrl', url: 'https://www.google.com/search?q=gemini' });
    expect(of(results, 'pastSearch')).toMatchObject([
      { title: 'gemini hack user', command: { type: 'openUrl', url: 'https://www.google.com/search?q=gemini%20hack%20user' } },
    ]);
    expect(of(results, 'history')).toMatchObject([
      { title: 'Haha, Hi Lyrics', url: 'https://www.genius.com/x', command: { type: 'openUrl', url: 'https://www.genius.com/x' } },
    ]);
    expect(new Set(ids(results)).size).toBe(results.length);
  });

  it('the rest follows, as search() gives it', () => {
    const { state, remote } = world();
    tab(state, 'weak', 'Agenda', 'https://cal.test/'); // "ge" inside a word: not strong
    const results = suggest(state, 'ge', remote, 50);
    expect(kinds(results).slice(-2)).toEqual(['pastSearch', 'tab']);
    expect(results.at(-1)).toMatchObject({ id: 'tab:weak', url: 'https://cal.test/' });
  });

  it('caps sections at 3/4/3/5', () => {
    const state = baseState();
    for (let i = 0; i < 5; i++) tab(state, `t${i}`, `Cat ${i}`, `https://t${i}.test/`, { lastActiveAt: i });
    const remote: Remote = {
      google: Array.from({ length: 7 }, (_, i) => `cat g${i}`),
      searches: Array.from({ length: 6 }, (_, i) => `cat s${i}`),
      pages: Array.from({ length: 8 }, (_, i) => page(`https://p${i}.test/`, `Cat page ${i}`)),
    };
    const results = suggest(state, 'cat', remote, 50);
    const strong = results.filter((r) => r.switchTab);
    expect(ids(strong)).toEqual(['tab:t4', 'tab:t3', 'tab:t2']);
    expect(of(results, 'suggestion')).toHaveLength(4);
    expect(of(results, 'pastSearch')).toHaveLength(3);
    expect(of(results, 'history')).toHaveLength(5);
    expect(ids(results.slice(-2))).toEqual(['tab:t1', 'tab:t0']); // the weaker remainder, not repeated
  });

  it('a strong tab match needs a prefix of title or address or every word starting a title word', () => {
    const state = baseState();
    tab(state, 'gem', 'Kịch bản Gemini', 'https://gemini.google.com/app/1');
    const strong = (query: string) => suggest(state, query, undefined, 50).filter((r) => r.switchTab).map((r) => r.id);
    expect(suggest(state, 'mini', undefined, 50).filter((r) => r.switchTab)).toEqual([]);
    expect(kinds(suggest(state, 'mini', undefined, 50))).toEqual(['web', 'tab']);
    for (const query of ['kich', 'Kịch BẢN', 'ban gem', 'gemini.google', 'https://gemini.g']) expect(strong(query)).toEqual(['tab:gem']);
    tab(state, 'www', 'X', 'https://www.figma.com/file');
    expect(strong('figma.com/f')).toEqual(['tab:www']);
    expect(strong('www.figma')).toEqual(['tab:www']);
  });

  it('only open, asleep and ghost tabs are strong', () => {
    const state = baseState();
    tab(state, 'a', 'Cat a', 'https://a.test/', { status: 'asleep', lastActiveAt: 3 });
    tab(state, 'b', 'Cat b', 'https://b.test/', { status: 'ghost', lastActiveAt: 2 });
    tab(state, 'c', 'Cat c', 'https://c.test/', { status: 'inactive', lastActiveAt: 9 });
    const results = suggest(state, 'cat', undefined, 50);
    expect(ids(results.filter((r) => r.switchTab))).toEqual(['tab:a', 'tab:b']);
    expect(results.find((r) => r.id === 'inactive:c')?.switchTab).toBeUndefined();
  });
});

describe('duplicates', () => {
  it('history drops pages that are open tabs or Frequent links, after normalising', () => {
    const { state, remote } = world();
    remote.pages.push(page('http://GEMINI.google.com/app/1/#top', 'Gemini again'), page('https://www.genius.com/x/', 'Genius twice'));
    const history = of(suggest(state, 'ge', remote, 50), 'history');
    expect(history.map((r) => r.url)).toEqual(['https://www.genius.com/x']);
    expect(of(suggest(state, 'github', remote, 50), 'history')).toEqual([]);
  });

  it('the same text appears once among suggestions and past searches, in the higher section', () => {
    const { state, remote } = world();
    const results = suggest(state, 'ge', remote, 50);
    expect(results.filter((r) => r.title === 'gemini neon').map((r) => r.kind)).toEqual(['suggestion']);
    remote.searches.push('Gemini Hack User');
    expect(titles(of(suggest(state, 'ge', remote, 50), 'pastSearch'))).toEqual(['gemini hack user']);
  });

  it('the query is compared with its inner spaces collapsed', () => {
    const state = baseState();
    const remote: Remote = { google: ['ge x', 'ge  x', 'ge xy'], searches: ['GE   X'], pages: [] };
    expect(titles(of(suggest(state, 'ge  x', remote, 50), 'suggestion'))).toEqual(['ge xy']);
    expect(of(suggest(state, 'ge  x', remote, 50), 'pastSearch')).toEqual([]);
  });

  it('a suggestion equal to the query is dropped', () => {
    const { state, remote } = world();
    expect(titles(of(suggest(state, 'ge', remote, 50), 'suggestion'))).not.toContain('ge');
    expect(titles(of(suggest(state, ' GE ', remote, 50), 'suggestion'))).not.toContain('ge');
  });

  it('past searches must match the query', () => {
    const { state, remote } = world();
    remote.searches.push('weather today');
    expect(titles(of(suggest(state, 'ge', remote, 50), 'pastSearch'))).toEqual(['gemini hack user']);
  });
});

describe('history', () => {
  it('an Inactive tab does not hide its page from history', () => {
    const state = baseState();
    tab(state, 'old', 'Old', 'https://github.com/foo', { status: 'inactive' });
    const remote: Remote = { google: [], searches: [], pages: [page('https://github.com/foo', 'Foo repo')] };
    const results = suggest(state, 'github.com/f', remote, 50);
    expect(of(results, 'history')).toMatchObject([{ id: 'history:github.com/foo', url: 'https://github.com/foo' }]);
    expect(completionFor('github.com/f', results)).toEqual({ resultId: 'history:github.com/foo', rest: 'oo' });
  });


  it('history keeps only allowed addresses', () => { // Review Focus 5
    const { state, remote } = world();
    remote.pages.push(page('file:///C:/settings.txt', 'settings'), page('javascript:alert(1)', 'settings'),
      page('chrome-extension://abc/settings.html', 'settings'));
    const results = suggest(state, 'settings', remote, 50);
    expect(of(results, 'history')).toEqual([]);
    expect(results.some((r) => r.url?.startsWith('chrome'))).toBe(false);
  });

  it('ranks by match quality, then visits, then recency', () => {
    const state = baseState();
    const remote: Remote = { google: [], searches: [], pages: [
      page('https://a.test/', 'The docs', 99, 9), page('https://b.test/', 'Docs b', 2, 1),
      page('https://c.test/', 'Docs c', 5, 1), page('https://d.test/', 'Docs d', 5, 7), page('https://e.test/', 'Nothing', 99, 9),
    ] };
    expect(of(suggest(state, 'docs', remote, 50), 'history').map((r) => r.url)).toEqual([
      'https://d.test/', 'https://c.test/', 'https://b.test/', 'https://a.test/',
    ]);
  });

  it('leaves out Google searches, which are past searches', () => {
    const state = baseState();
    const remote: Remote = { google: [], searches: [], pages: [page('https://www.google.com/search?q=cats', 'cats - Google Search')] };
    expect(of(suggest(state, 'cats', remote, 50), 'history')).toEqual([]);
  });

  it('a page without a title is called by its host', () => {
    const state = baseState();
    const remote: Remote = { google: [], searches: [], pages: [page('https://www.docs.test/x', ' ')] };
    expect(of(suggest(state, 'docs', remote, 50), 'history')).toMatchObject([{ title: 'docs.test' }]);
  });
});

describe('without remote', () => {
  it("without remote, equals today's search() but with strong tabs and the web row first", () => {
    const { state } = world();
    tab(state, 'weak', 'Agenda', 'https://cal.test/');
    const today = search(state, 'ge', 50);
    const expected = [today.find((r) => r.id === 'tab:gem')!, today.at(-1)!, ...today.slice(0, -1).filter((r) => r.id !== 'tab:gem')];
    const results = suggest(state, 'ge', undefined, 50);
    expect(ids(results)).toEqual(ids(expected));
    expect(results[0]!.switchTab).toBe(true);
    expect(suggest(state, 'ge', { pages: [], searches: [], google: [] }, 50)).toEqual(results);
    expect(kinds(suggest(state, 'nothing here', undefined, 50))).toEqual(['web']);
  });

  it('empty query ignores remote', () => {
    const { state, remote } = world();
    for (const query of ['', '  ']) expect(suggest(state, query, remote, 50)).toEqual(search(state, '', 50));
    expect(suggest(state, '', remote, 3)).toEqual(search(state, '', 3));
  });

  it('the limit counts every row, the web row included, and cuts from the end', () => {
    const { state, remote } = world();
    const all = suggest(state, 'ge', remote, 50);
    expect(suggest(state, 'ge', remote, 4)).toEqual(all.slice(0, 4));
    expect(suggest(state, 'example.com', undefined, 1)).toMatchObject([{ id: 'web', title: 'Open example.com' }]);
  });
});

describe('addresses', () => {
  it('normalizeUrl drops scheme, "www.", trailing slash and hash; lower-cases the host', () => {
    expect(normalizeUrl('https://www.GitHub.com/')).toBe('github.com');
    expect(normalizeUrl('http://github.com')).toBe('github.com');
    expect(normalizeUrl('https://Site.test/Path/?q=A#x')).toBe('site.test/Path?q=A');
    expect(normalizeUrl('https://site.test/a/#top')).toBe('site.test/a');
  });

  it('normalizeUrl drops the default port and survives what does not parse', () => {
    expect(normalizeUrl('https://github.com:443/')).toBe(normalizeUrl('https://github.com'));
    expect(normalizeUrl('http://site.test:8080/')).toBe('site.test:8080');
    for (const odd of ['http://[bad', 'not a url', '', '%%%']) expect(() => normalizeUrl(odd)).not.toThrow();
    expect(normalizeUrl('WWW.Site.test/x/')).toBe('site.test/x');
  });

  it('searchTermOf reads the query of a Google search', () => {
    expect(searchTermOf('https://www.google.com/search?q=a+b&x=1')).toBe('a b');
    expect(searchTermOf('https://www.google.com.vn/search?q=x')).toBe('x');
    expect(searchTermOf('https://google.de/search?q=%C4%91%C6%B0%E1%BB%9Dng')).toBe('đường');
    expect(searchTermOf('https://maps.google.com/search?q=x')).toBeUndefined();
    expect(searchTermOf('https://www.google.com/maps?q=x')).toBeUndefined();
    expect(searchTermOf('https://www.google.com/search?q=')).toBeUndefined();
    expect(searchTermOf('https://www.google.evil.test/search?q=x')).toBeUndefined();
    expect(searchTermOf('not a url')).toBeUndefined();
  });
});

describe('completion', () => {
  const results = () => {
    const { state, remote } = world();
    return suggest(state, 'ge', remote, 50);
  };

  it('completes the first open tab or history page whose address starts with the text', () => {
    const r = results();
    expect(completionFor('ge', r)).toEqual({ resultId: 'history:genius.com/x', rest: 'nius.com/x' }); // a link comes before a tab
    expect(completionFor('GE', r)).toEqual({ resultId: 'history:genius.com/x', rest: 'nius.com/x' });
    expect(completionFor('gem', r)).toEqual({ resultId: 'tab:gem', rest: 'ini.google.com/app/1' });
    expect(completionFor('mini', r)).toBeUndefined();
    expect(completionFor('https://ge', r)).toEqual({ resultId: 'tab:gem', rest: 'mini.google.com/app/1' });
    expect(completionFor('gen', r)).toEqual({ resultId: 'history:genius.com/x', rest: 'ius.com/x' });
    expect(completionFor('www.gen', r)).toEqual({ resultId: 'history:genius.com/x', rest: 'ius.com/x' });
    expect(completionFor('', r)).toBeUndefined();
  });

  it('nothing to fill in when the text is the whole address', () => {
    const r = results();
    expect(completionFor('gemini.google.com/app/1', r)).toBeUndefined();
    expect(completionFor('https://GEMINI.google.com/app/1', r)).toBeUndefined();
    expect(completionFor('gemini.google.com/app/', r)).toEqual({ resultId: 'tab:gem', rest: '1' });
  });

  it('looks only at strong tabs and history pages', () => {
    const state = baseState();
    tab(state, 'weak', 'Agenda', 'https://geo.test/', { status: 'inactive' });
    const r = suggest(state, 'ge', undefined, 50);
    expect(r.some((x) => x.url === 'https://geo.test/')).toBe(true);
    expect(completionFor('ge', r)).toBeUndefined();
  });
});
