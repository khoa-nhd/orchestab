import { describe, expect, it } from 'vitest';
import { createInitialState } from '../../src/core/defaults';
import { isAllowedUrl, parseBackup, serializeBackup } from '../../src/core/schema';
import type { AppState, Tab, Widget } from '../../src/core/types';

let n = 0;
const ctx = { now: 1000, newId: () => `id${++n}` };

function liveTab(id: string, groupId: string, url: string): Tab {
  return {
    id, groupId, url, title: id, status: 'open', chromeTabId: 7, windowId: 3, active: true, pinned: false,
    audible: true, dirty: true, neverSleep: false, lastActiveAt: 5,
  };
}

function stateWith(tabs: Tab[], widgets: Widget[] = []): AppState {
  const s = createInitialState(ctx);
  const ws = s.workspaces[s.activeWorkspaceId]!;
  const ung = s.groups[ws.ungroupedId]!;
  for (const t of tabs) {
    s.tabs[t.id] = { ...t, groupId: ung.id };
    ung.tabIds.push(t.id);
  }
  for (const w of widgets) {
    s.widgets[w.id] = { ...w, workspaceId: ws.id };
    ws.boards.tabs[1]!.push({ kind: w.kind, id: w.id });
  }
  return s;
}

const parse = (s: unknown) => parseBackup(JSON.stringify({ app: 'orchestab', state: s }));

describe('createInitialState', () => {
  it('creates Main with 4 columns and spec defaults', () => {
    const s = createInitialState(ctx);
    const ws = s.workspaces[s.activeWorkspaceId]!;
    expect(ws.name).toBe('Main');
    expect(s.settings).toMatchObject({
      sleepEnabled: true, sleepAfterMinutes: 30, inactiveEnabled: true,
      inactiveAfterDays: 7, syncChromeGroups: true, pinAppTab: true, overrideNewTab: true, columns: 4,
    });
    expect(ws.boards.tabs).toHaveLength(4);
    expect(ws.boards.frequent).toHaveLength(4);
    expect(s.groups[ws.ungroupedId]).toMatchObject({ kind: 'ungrouped', workspaceId: ws.id });
    expect(ws.boards.tabs[0]).toEqual([{ kind: 'group', id: ws.ungroupedId }]);
  });
});

describe('backup', () => {
  it('round-trips a backup', () => {
    const s = createInitialState(ctx);
    expect(parseBackup(serializeBackup(s))).toEqual({ ok: true, backup: { app: 'orchestab', state: s } });
  });

  it('round-trips a data-URL wallpaper', () => {
    const s = createInitialState(ctx);
    const r = parseBackup(serializeBackup(s, 'data:image/png;base64,AAAA'));
    expect(r).toEqual({ ok: true, backup: { app: 'orchestab', state: s, wallpaper: 'data:image/png;base64,AAAA' } });
  });

  it.each(['', '{', '[]', '{"app":"other"}', 'null', '{"app":"orchestab"}', '{"app":"orchestab","state":{}}'])(
    'refuses %s', (j) => expect(parseBackup(j).ok).toBe(false));

  it('refuses dangling references', () => {
    const s = createInitialState(ctx);
    s.groups[s.workspaces[s.activeWorkspaceId]!.ungroupedId]!.tabIds.push('missing');
    expect(parse(s).ok).toBe(false);
  });

  it('refuses a board with a missing panel or the wrong column count', () => {
    const a = createInitialState(ctx);
    a.workspaces[a.activeWorkspaceId]!.boards.tabs[2]!.push({ kind: 'note', id: 'missing' });
    expect(parse(a).ok).toBe(false);
    const b = createInitialState(ctx);
    b.workspaces[b.activeWorkspaceId]!.boards.frequent.pop();
    expect(parse(b).ok).toBe(false);
  });

  it('drops javascript: and data: links and tabs, keeps the rest', () => {
    const note = (id: string, url: string) => ({ id, url, title: id });
    const widget: Widget = {
      id: 'w1', workspaceId: 'x', kind: 'links', title: 'L', collapsed: false, view: { layout: 'list', size: 'M' },
      links: [note('l1', 'javascript:alert(1)'), note('l2', 'https://good.example/'), note('l3', 'data:text/html,x')],
    };
    const s = stateWith(
      [liveTab('t1', '', 'javascript:alert(1)'), liveTab('t2', '', 'https://ok.example/'), liveTab('t3', '', 'data:text/html,x')],
      [widget],
    );
    s.workspaces[s.activeWorkspaceId]!.inactiveTabIds.push('t1');
    const r = parse(s);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const out = r.backup.state;
    const links = (out.widgets['w1'] as Extract<Widget, { kind: 'links' }>).links;
    expect(links).toHaveLength(1);
    expect(links[0]!.url).toBe('https://good.example/');
    expect(Object.keys(out.tabs)).toEqual(['t2']);
    // every reference was cleaned up along with the dropped tabs
    expect(out.groups[out.workspaces[out.activeWorkspaceId]!.ungroupedId]!.tabIds).toEqual(['t2']);
    expect(out.workspaces[out.activeWorkspaceId]!.inactiveTabIds).toEqual([]);
  });

  it('turns open and asleep tabs into ghosts without Chrome fields', () => {
    const s = stateWith([liveTab('t1', '', 'https://a.example/'), { ...liveTab('t2', '', 'https://b.example/'), status: 'asleep' }]);
    const r = parse(s);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const id of ['t1', 't2']) {
      const t = r.backup.state.tabs[id]!;
      expect(t.status).toBe('ghost');
      expect(t).not.toHaveProperty('chromeTabId');
      expect(t).not.toHaveProperty('windowId');
      expect(t).toMatchObject({ active: false, audible: false, dirty: false });
    }
  });

  it('cleans undo entries too', () => {
    const s = stateWith([]);
    s.undo.push({
      id: 'u1', at: 1, label: 'Close', kind: 'tabs', groups: [], widgets: [],
      tabs: [
        { tab: liveTab('t1', 'g', 'javascript:alert(1)'), index: 0 },
        { tab: liveTab('t2', 'g', 'https://ok.example/'), index: 1 },
      ],
    });
    const r = parse(s);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const tabs = r.backup.state.undo[0]!.tabs;
    expect(tabs.map((e) => e.tab.id)).toEqual(['t2']);
    expect(tabs[0]!.tab.status).toBe('ghost');
  });

  it('ignores a wallpaper that is not an image data URL', () => {
    const r = parseBackup(JSON.stringify({ app: 'orchestab', state: createInitialState(ctx), wallpaper: 'https://evil.example/x.png' }));
    expect(r.ok && r.backup.wallpaper).toBeFalsy();
  });
});

describe('isAllowedUrl', () => {
  it.each([
    ['javascript:alert(1)', false], ['data:text/html,x', false], ['https://a.b', true], ['chrome://settings', true], ['nope', false],
    ['http://a.b', true], ['file:///c:/x', true], ['chrome-extension://abc/x.html', true], ['about:blank', true],
    ['ftp://a.b', true], ['blob:https://a.b/1', false], ['', false],
  ])('isAllowedUrl(%s)', (u, ok) => expect(isAllowedUrl(u)).toBe(ok));
});
