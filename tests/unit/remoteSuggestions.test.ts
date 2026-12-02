import { describe, expect, it, vi } from 'vitest';
import { fetchRemote } from '../../src/host/remoteSuggestions';

const item = (url: string, extra: Partial<chrome.history.HistoryItem> = {}): chrome.history.HistoryItem => ({ id: url, url, ...extra });
const json = (body: unknown) => ({ json: async () => body }) as Response;
const signal = () => new AbortController().signal;
const deps = (items: chrome.history.HistoryItem[] = [], fetchImpl: typeof fetch = vi.fn(async () => json(['x', []])) as unknown as typeof fetch) => (
  { history: vi.fn(async () => items), fetch: fetchImpl }
);

describe('fetchRemote', () => {
  it('asks Google only when google is true, with the encoded query', async () => {
    const d = deps([], vi.fn(async () => json(['a&b', ['a&b c', 7, 'a&b d']])) as unknown as typeof fetch);
    expect((await fetchRemote('a&b', { google: false, signal: signal() }, d)).google).toEqual([]);
    expect(d.fetch).not.toHaveBeenCalled();
    expect((await fetchRemote('a&b', { google: true, signal: signal() }, d)).google).toEqual(['a&b c', 'a&b d']);
    const url = new URL(vi.mocked(d.fetch).mock.calls[0]![0] as string);
    expect(url.origin + url.pathname).toBe('https://suggestqueries.google.com/complete/search');
    expect(url.search).toContain('q=a%26b');
    expect(url.searchParams.get('client')).toBe('chrome');
    expect(url.searchParams.get('ie')).toBe('UTF-8'); // Vietnamese and other non-ASCII text both ways
    expect(url.searchParams.get('oe')).toBe('UTF-8');
    await fetchRemote('  ', { google: true, signal: signal() }, d);
    expect(d.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('offline'))],
    ['is html', () => Promise.resolve({ json: async () => { throw new SyntaxError('<html>'); } } as unknown as Response)],
    ['is an object', () => Promise.resolve(json({}))],
  ])('google failure leaves the section out (%s)', async (_, reply) => {
    const d = deps([item('https://example.com/a', { title: 'A' })], vi.fn(reply) as unknown as typeof fetch);
    const remote = await fetchRemote('a', { google: true, signal: signal() }, d);
    expect(remote.google).toEqual([]);
    expect(remote.pages.map((p) => p.url)).toEqual(['https://example.com/a']);
  });

  it('a failing history leaves pages and searches out', async () => {
    const d = { history: vi.fn(async () => { throw new Error('no'); }), fetch: vi.fn(async () => json(['a', ['ab']])) as unknown as typeof fetch };
    expect(await fetchRemote('a', { google: true, signal: signal() }, d)).toEqual({ pages: [], searches: [], google: ['ab'] });
  });

  it('splits history into past searches and pages', async () => {
    const d = deps([
      item('https://www.google.com/search?q=Cats+food', { lastVisitTime: 1 }),
      item('https://example.com/cats', { title: 'Cats', visitCount: 3, lastVisitTime: 5 }),
      item('https://www.google.com/search?q=cats+care', { lastVisitTime: 9 }),
      item('https://www.google.de/search?q=cats+FOOD', { lastVisitTime: 4 }),
      item('chrome://history', { lastVisitTime: 2 }),
      item('https://other.example/'),
    ]);
    const remote = await fetchRemote('cats', { google: false, signal: signal() }, d);
    expect(remote.searches).toEqual(['cats care', 'cats FOOD']);
    expect(remote.pages).toEqual([
      { url: 'https://example.com/cats', title: 'Cats', visitCount: 3, lastVisitTime: 5 },
      { url: 'https://other.example/', title: '', visitCount: 0, lastVisitTime: 0 },
    ]);
    expect(d.history).toHaveBeenCalledWith({ text: 'cats', maxResults: 100, startTime: 0 });
  });

  it('rejects with AbortError when the signal aborts', async () => {
    const controller = new AbortController();
    const d = { history: vi.fn(async () => []), fetch: vi.fn(async () => { controller.abort(); throw new DOMException('aborted', 'AbortError'); }) as unknown as typeof fetch };
    await expect(fetchRemote('a', { google: true, signal: controller.signal }, d)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
