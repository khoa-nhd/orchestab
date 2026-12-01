import { describe, expect, it } from 'vitest';
import { search, type SearchResult } from '../../src/core/search';
import type { AppState, Tab } from '../../src/core/types';
import { addGroup, addLinks, addTab, addWorkspace, baseState } from '../ui/fakeHost';

const named = (s: AppState, id: string, title: string, patch: Partial<Tab> = {}, groupId = 'u1') => (
  addTab(s, groupId, id, { title, url: 'https://site.test/', ...patch })
);
function stash(s: AppState, id: string, workspaceId = 'w1'): void {
  const t = s.tabs[id]!;
  const g = s.groups[t.groupId]!;
  g.tabIds = g.tabIds.filter((x) => x !== id);
  t.status = 'inactive';
  t.origin = { groupId: g.id, title: g.title, color: g.color, kind: g.kind, index: 0 };
  t.groupId = s.workspaces[workspaceId]!.ungroupedId;
  s.workspaces[workspaceId]!.inactiveTabIds.push(id);
}
const ids = (results: SearchResult[]) => results.map((r) => r.id);
const of = (results: SearchResult[], ...kinds: SearchResult['kind'][]) => results.filter((r) => kinds.includes(r.kind));
const titles = (results: SearchResult[]) => results.map((r) => r.title);

describe('matching', () => {
  it('matches title, hostname and path, ignoring case and Vietnamese diacritics ("duong" finds "Đường")', () => {
    const s = baseState();
    named(s, 'title', 'Đường dài');
    named(s, 'host', 'A', { url: 'https://www.duong.vn/' });
    named(s, 'path', 'B', { url: 'https://site.test/%C4%91%C6%B0%E1%BB%9Dng/x' });
    named(s, 'none', 'C', { url: 'https://site.test/?q=duong#duong' });
    for (const query of ['duong', 'DUONG', 'Đường', 'đường', ' duong ']) {
      expect(new Set(ids(of(search(s, query), 'tab')))).toEqual(new Set(['tab:title', 'tab:host', 'tab:path']));
    }
    expect(ids(of(search(s, 'đường'.normalize('NFD')), 'tab'))).toHaveLength(3);
  });

  it('takes addresses that cannot be decoded or parsed', () => {
    const s = baseState();
    named(s, 'odd', '', { url: 'https://site.test/%E0%A4%A' });
    named(s, 'bad', '', { url: 'not an address' });
    expect(ids(of(search(s, '%E0%A4%A'), 'tab'))).toEqual(['tab:odd']);
    expect(of(search(s, 'an addr'), 'tab')).toMatchObject([{ id: 'tab:bad', title: 'not an address' }]);
  });

  it('finds a word of an address together with its path', () => {
    const s = baseState();
    named(s, 'a', 'X', { url: 'https://www.github.com/pulls/mine' });
    for (const query of ['github.com/pulls', 'www.github', 'pulls/mine', 'mine']) {
      expect(ids(of(search(s, query), 'tab'))).toEqual(['tab:a']);
    }
  });

  it('all words must match, each in any field', () => {
    const s = baseState();
    named(s, 'a', 'Roadmap Q1', { url: 'https://linear.app/plan' });
    named(s, 'b', 'Roadmap Q2', { url: 'https://figma.com/' });
    expect(ids(of(search(s, 'linear road plan'), 'tab'))).toEqual(['tab:a']);
    expect(ids(of(search(s, 'roadmap'), 'tab'))).toHaveLength(2);
    expect(of(search(s, 'linear figma'), 'tab')).toEqual([]);
  });

  it('a tab without a title is called by its host', () => {
    const s = baseState();
    named(s, 'a', ' ', { url: 'https://docs.test/x' });
    expect(of(search(s, 'docs'), 'tab')[0]).toMatchObject({ title: 'docs.test', command: { type: 'openTab', tabId: 'a' } });
  });
});

describe('order', () => {
  it('orders prefix > word start > substring, and open tab > asleep/ghost > link > inactive > command', () => {
    const s = baseState();
    named(s, 'sub', 'Resets');
    named(s, 'word', 'All sets');
    named(s, 'prefix', 'Sets of all');
    expect(ids(of(search(s, 'set'), 'tab'))).toEqual(['tab:prefix', 'tab:word', 'tab:sub']);

    const k = baseState();
    named(k, 'old', 'Settle');
    stash(k, 'old');
    addLinks(k, 'l', ['x']).links[0]!.title = 'Setlist';
    named(k, 'ghost', 'Set C', { status: 'ghost', lastActiveAt: 9 });
    named(k, 'asleep', 'Set B', { status: 'asleep', lastActiveAt: 8 });
    named(k, 'open', 'Set A', { lastActiveAt: 1 });
    named(k, 'word', 'The set'); // an open tab, but not at its beginning
    expect(ids(search(k, 'set'))).toEqual([
      'tab:open', 'tab:ghost', 'tab:asleep', 'link:l:x', 'inactive:old', 'command:settings', 'tab:word', 'web',
    ]);
  });

  it('ties: the more recent, then the title', () => {
    const s = baseState();
    named(s, 'c', 'Cat c', { lastActiveAt: 1 });
    named(s, 'b', 'Cat b', { lastActiveAt: 1 });
    named(s, 'z', 'Cat z', { lastActiveAt: 2 });
    expect(ids(of(search(s, 'cat'), 'tab'))).toEqual(['tab:z', 'tab:b', 'tab:c']);
  });

  it('of several words the worst counts, unless they stand together', () => {
    const s = baseState();
    named(s, 'apart', 'Plan of a product', { lastActiveAt: 9 });
    named(s, 'together', 'Product plan');
    expect(ids(of(search(s, 'product plan'), 'tab'))).toEqual(['tab:together', 'tab:apart']);
  });

  it('a host counts from behind its "www."', () => {
    const s = baseState();
    named(s, 'a', 'X', { url: 'https://news.git.test/', lastActiveAt: 9 });
    named(s, 'b', 'Y', { url: 'https://www.git.test/' });
    expect(ids(of(search(s, 'git'), 'tab'))).toEqual(['tab:b', 'tab:a']);
  });

  it('gives at most the limit, 50 unless it is said, the web result included', () => {
    const s = baseState();
    for (let i = 0; i < 80; i++) named(s, `t${i}`, `Cat ${i}`);
    expect(search(s, 'cat')).toHaveLength(50);
    expect(search(s, 'cat').at(-1)!.kind).toBe('web');
    expect(search(s, 'cat', 3).map((r) => r.kind)).toEqual(['tab', 'tab', 'web']);
  });
});

describe('the web', () => {
  it('always ends with one web result; "example.com" opens the address, "cats" searches Google', () => {
    const s = baseState();
    named(s, 'a', 'Cats');
    for (const query of ['', 'cats', 'example.com', 'nothing like it']) {
      const results = search(s, query);
      expect(of(results, 'web')).toHaveLength(1);
      expect(results.at(-1)!.kind).toBe('web');
    }
    expect(search(s, 'example.com').at(-1)).toMatchObject({
      id: 'web', title: 'Open example.com', command: { type: 'openUrl', url: 'https://example.com' },
    });
    expect(search(s, ' cats ').at(-1)).toMatchObject({
      id: 'web', title: 'Search Google for “cats”', command: { type: 'openUrl', url: 'https://www.google.com/search?q=cats' },
    });
  });
});

describe('workspaces', () => {
  it('searches every workspace', () => {
    const s = baseState();
    addWorkspace(s, 'w2', 'Side');
    addGroup(s, 'g2', { workspaceId: 'w2', title: 'Reading' });
    named(s, 'there', 'Cat one', {}, 'g2');
    named(s, 'stashed', 'Cat two', {}, 'g2');
    stash(s, 'stashed', 'w2');
    addLinks(s, 'l2', ['x'], { workspaceId: 'w2', title: 'Daily' }).links[0]!.title = 'Cat three';
    const results = of(search(s, 'cat'), 'tab', 'link', 'inactive');
    expect(ids(results)).toEqual(['tab:there', 'link:l2:x', 'inactive:stashed']);
    expect(results.map((r) => r.command)).toEqual([
      { type: 'openTab', tabId: 'there' }, { type: 'openUrl', url: 'https://x.example.com/' }, { type: 'openTab', tabId: 'stashed' },
    ]);
    expect(results.map((r) => r.subtitle)).toEqual([
      'site.test · Reading · Side', 'x.example.com · Daily · Side', 'site.test · Inactive · Side',
    ]);
  });
});

describe('commands', () => {
  const all = (s: AppState, can?: { sleep: boolean }) => of(search(s, '', 50, can), 'command');

  it('an empty query gives the recent tabs, then the commands', () => {
    const s = baseState();
    named(s, 'a', 'A', { lastActiveAt: 1 });
    named(s, 'b', 'B', { lastActiveAt: 3, status: 'ghost' });
    named(s, 'c', 'C', { lastActiveAt: 2 });
    named(s, 'gone', 'D', { lastActiveAt: 9 });
    stash(s, 'gone');
    for (const query of ['', '  ']) {
      const results = search(s, query);
      expect(ids(results).slice(0, 3)).toEqual(['tab:b', 'tab:c', 'tab:a']);
      expect(results.slice(3, -1).every((r) => r.kind === 'command')).toBe(true);
    }
  });

  it('many tabs leave room for the commands', () => {
    const s = baseState();
    for (let i = 0; i < 80; i++) named(s, `t${i}`, `T${i}`, { lastActiveAt: i });
    expect(of(search(s, ''), 'tab')[0]!.id).toBe('tab:t79');
    expect(titles(all(s))).toContain('Settings');
  });

  it('lists what can be done now', () => {
    const s = baseState();
    expect(titles(all(s))).toEqual(['Settings', 'Toggle Frequent', 'New group', 'New workspace', 'Collapse all']);
    expect(all(s).map((r) => r.command)).toEqual(
      ['settings', 'frequent', 'newGroup', 'newWorkspace', 'collapseAll'].map((action) => ({ type: 'ui', action })),
    );
    addWorkspace(s, 'w2', 'Side');
    named(s, 'a', 'A');
    named(s, 'here', 'B', { active: true });
    named(s, 'asleep', 'C', { status: 'asleep' });
    named(s, 'there', 'D', {}, 'w2-u');
    s.groups.u1!.collapsed = true;
    s.undo = [{ id: 'e', at: 0, label: 'Closed X', kind: 'tabs', tabs: [], groups: [], widgets: [] }];
    const results = all(s, { sleep: true });
    expect(titles(results)).toEqual([
      'Settings', 'Toggle Frequent', 'New group', 'New workspace', 'Expand all', 'Sleep all tabs of this workspace',
      'Move this workspace to Inactive', 'Undo last close', 'Switch to Side',
    ]);
    expect(results.slice(5).map((r) => r.command)).toEqual([
      { type: 'sleepTabs', tabIds: ['a'] }, { type: 'stashWorkspace', id: 'w1' }, { type: 'undo' }, { type: 'selectWorkspace', id: 'w2' },
    ]);
    expect(results[7]!.subtitle).toBe('Closed X');
    expect(titles(all(s, { sleep: false }))).not.toContain('Sleep all tabs of this workspace');
    expect(titles(all(s))).not.toContain('Sleep all tabs of this workspace');
  });

  it('are found by words', () => {
    const s = baseState();
    addWorkspace(s, 'w2', 'Cá nhân');
    expect(titles(search(s, 'switch ca nhan'))).toEqual(['Switch to Cá nhân', 'Search Google for “switch ca nhan”']);
  });
});

it('ids are unique and stay the same', () => {
  const s = baseState();
  addWorkspace(s, 'w2', 'Side');
  named(s, 'a', 'Same');
  named(s, 'b', 'Same');
  addLinks(s, 'l', ['x', 'y']);
  addLinks(s, 'm', ['x']);
  for (const query of ['', 'same', 'link', 's']) {
    const found = ids(search(s, query));
    expect(new Set(found).size).toBe(found.length);
    expect(ids(search(structuredClone(s), query))).toEqual(found);
  }
});

it('searches 2000 items in under 100 ms', () => { // Review Focus 5
  const s = baseState();
  for (let i = 0; i < 1000; i++) named(s, `t${i}`, `Đường dẫn số ${i}`, { url: `https://host${i}.test/th%C6%B0%20m%E1%BB%A5c/${i}` });
  for (let i = 0; i < 500; i++) {
    named(s, `i${i}`, `Trang đã cất ${i}`);
    stash(s, `i${i}`);
  }
  addLinks(s, 'l', Array.from({ length: 500 }, (_, i) => `k${i}`));
  search(s, 'warm');
  for (const query of ['', 'd', 'duong so 9', 'host', 'no such thing at all']) {
    const before = performance.now();
    search(s, query);
    expect(performance.now() - before).toBeLessThan(100);
  }
});
