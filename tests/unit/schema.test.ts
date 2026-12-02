import { describe, expect, it } from 'vitest';
import { createInitialState } from '../../src/core/defaults';
import { updateSettings } from '../../src/core/commands/settings';
import { fillSettings, isAllowedUrl, parseBackup, serializeBackup, settingsSchema } from '../../src/core/schema';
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
    (w.kind === 'links' ? ws.boards.frequent[0]! : ws.boards.tabs[1]!).push({ kind: w.kind, id: w.id });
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

  it('brings hostile delays into their range, as whole numbers, and tells of each', () => {
    const s = createInitialState(ctx);
    Object.assign(s.settings, { sleepAfterMinutes: 0.0001, inactiveAfterDays: 99999 });
    const r = parse(s);
    expect(r.ok && r.backup.state.settings).toMatchObject({ sleepAfterMinutes: 1, inactiveAfterDays: 365 });
    expect(r.ok && r.notes).toEqual([
      'Sleep after was 0.0001 minutes: 1 is used.', 'Move to Inactive after was 99999 days: 365 is used.',
    ]);
    Object.assign(s.settings, { sleepAfterMinutes: 2.5, inactiveAfterDays: 7 });
    const rounded = parse(s);
    expect(rounded.ok && rounded.backup.state.settings.sleepAfterMinutes).toBe(3);
    expect(rounded.ok && rounded.notes).toEqual(['Sleep after was 2.5 minutes: 3 is used.']);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, '30', null])('refuses a delay of %s, which is no number', (value) => {
    const s = createInitialState(ctx);
    (s.settings as unknown as Record<string, unknown>).inactiveAfterDays = value; // JSON writes NaN and Infinity as null
    expect(parse(s).ok).toBe(false);
  });

  it('brings a negative delay up to 1', () => {
    const s = createInitialState(ctx);
    s.settings.sleepAfterMinutes = -5;
    const r = parse(s);
    expect(r.ok && r.backup.state.settings.sleepAfterMinutes).toBe(1);
  });

  it('keeps the ranges in the schema itself: a stored state with a hostile delay is not valid', () => {
    const s = createInitialState(ctx);
    expect(settingsSchema.safeParse({ ...s.settings, sleepAfterMinutes: 0.5 }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...s.settings, inactiveAfterDays: 366 }).success).toBe(false);
    expect(settingsSchema.safeParse(s.settings).success).toBe(true);
  });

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
    s.tabs['t4'] = { ...liveTab('t4', s.workspaces[s.activeWorkspaceId]!.ungroupedId, 'javascript:alert(2)'), status: 'inactive' };
    s.workspaces[s.activeWorkspaceId]!.inactiveTabIds.push('t4');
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

describe('undo cleanup', () => {
  it('removes tabs dropped from an undo entry out of its groups and workspace', () => {
    const s = stateWith([]);
    const base = createInitialState(ctx);
    const wsId = s.activeWorkspaceId;
    const g = { ...s.groups[s.workspaces[wsId]!.ungroupedId]!, id: 'ug', kind: 'normal' as const, tabIds: ['t1', 't2'] };
    const w = { ...base.workspaces[base.activeWorkspaceId]!, id: 'uw', inactiveTabIds: ['t1', 't2'] };
    s.undo.push({
      id: 'u1', at: 1, label: 'x', kind: 'group', widgets: [], workspace: { workspace: w, index: 0 },
      groups: [{ group: g, column: 0, index: 0 }],
      tabs: [
        { tab: liveTab('t1', 'ug', 'javascript:alert(1)'), index: 0 },
        { tab: liveTab('t2', 'ug', 'https://ok.example/'), index: 1 },
      ],
    });
    const r = parse(s);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const u = r.backup.state.undo[0]!;
    expect(u.groups[0]!.group.tabIds).toEqual(['t2']);
    expect(u.workspace!.workspace.inactiveTabIds).toEqual(['t2']);
  });
});

describe('membership consistency', () => {
  const refused = (mutate: (s: AppState) => void) => {
    const s = stateWith([liveTab('t1', '', 'https://a.example/')], [{
      id: 'w1', workspaceId: '', kind: 'note', title: 'N', collapsed: false, text: '',
    }]);
    mutate(s);
    expect(parse(s).ok).toBe(false);
  };
  const ws = (s: AppState) => s.workspaces[s.activeWorkspaceId]!;
  const ung = (s: AppState) => s.groups[ws(s).ungroupedId]!;

  it('accepts the consistent baseline', () => {
    const s = stateWith([liveTab('t1', '', 'https://a.example/')]);
    expect(parse(s).ok).toBe(true);
  });
  it('refuses a tab in two groups', () => refused((s) => {
    s.groups['g2'] = { ...ung(s), id: 'g2', kind: 'normal', tabIds: ['t1'] };
    ws(s).boards.tabs[2]!.push({ kind: 'group', id: 'g2' });
  }));
  it('refuses a tab in no group', () => refused((s) => { ung(s).tabIds = []; }));
  it('refuses a tab listed twice in a group', () => refused((s) => { ung(s).tabIds.push('t1'); }));
  it('refuses a tab whose groupId differs from its group', () => refused((s) => {
    s.groups['g2'] = { ...ung(s), id: 'g2', kind: 'normal', tabIds: [] };
    ws(s).boards.tabs[2]!.push({ kind: 'group', id: 'g2' });
    s.tabs['t1']!.groupId = 'g2';
  }));
  it('refuses an inactive tab missing from inactiveTabIds', () => refused((s) => {
    s.tabs['t1']!.status = 'inactive'; ung(s).tabIds = [];
  }));
  it('refuses an inactive tab that is also in a group', () => refused((s) => {
    s.tabs['t1']!.status = 'inactive'; ws(s).inactiveTabIds.push('t1');
  }));
  it('refuses an inactive tab listed twice', () => refused((s) => {
    s.tabs['t1']!.status = 'inactive'; ung(s).tabIds = []; ws(s).inactiveTabIds.push('t1', 't1');
  }));
  it('refuses a group on no board or on two cells', () => {
    refused((s) => { ws(s).boards.tabs[0] = []; });
    refused((s) => { ws(s).boards.tabs[1]!.push({ kind: 'group', id: ung(s).id }); });
  });
  it('refuses a widget on no board or on two cells', () => {
    refused((s) => { ws(s).boards.tabs[1] = []; });
    refused((s) => { ws(s).boards.frequent[0]!.push({ kind: 'note', id: 'w1' }); });
  });
  it('refuses a group or widget placed on another workspace', () => refused((s) => {
    const other = createInitialState({ now: 1, newId: () => `o${++n}` });
    const o = other.workspaces[other.activeWorkspaceId]!;
    s.workspaces[o.id] = { ...o, boards: { tabs: [[], [], [], []], frequent: [[], [], [], []] } };
    s.workspaces[o.id]!.boards.tabs[0]!.push({ kind: 'note', id: 'w1' });
    s.workspaceOrder.push(o.id);
    ws(s).boards.tabs[1] = [];
    s.groups[o.ungroupedId] = { ...other.groups[o.ungroupedId]! };
    s.groups[o.ungroupedId]!.workspaceId = o.id;
    s.workspaces[o.id]!.boards.tabs[1]!.push({ kind: 'group', id: o.ungroupedId });
  }));
  it('refuses a panel whose kind does not match', () => refused((s) => {
    ws(s).boards.tabs[1] = [{ kind: 'todo', id: 'w1' }];
  }));
  it('refuses links on the tabs board and groups on the frequent board', () => {
    refused((s) => {
      s.widgets['w1'] = { id: 'w1', workspaceId: s.activeWorkspaceId, kind: 'links', title: 'L', collapsed: false, links: [], view: { layout: 'list', size: 'M' } };
      ws(s).boards.tabs[1] = [{ kind: 'links', id: 'w1' }];
    });
    refused((s) => {
      ws(s).boards.tabs[0] = []; ws(s).boards.frequent[0]!.push({ kind: 'group', id: ung(s).id });
    });
  });
  it('refuses workspaceOrder that does not match workspaces exactly', () => {
    refused((s) => { s.workspaceOrder.push(s.activeWorkspaceId); });
    refused((s) => { s.workspaceOrder = []; });
    refused((s) => { s.workspaceOrder = ['nope']; });
  });
  it('accepts an inactive tab whose origin points to a deleted group', () => {
    const s = stateWith([liveTab('t1', '', 'https://a.example/')]);
    ung(s).tabIds = [];
    ws(s).inactiveTabIds.push('t1');
    Object.assign(s.tabs['t1']!, { status: 'inactive', origin: { groupId: 'gone', title: 'G', color: 'blue', kind: 'normal', index: 0 } });
    expect(parse(s).ok).toBe(true);
  });
  it('accepts an origin with Never sleep and a view, and refuses one with a bad view', () => {
    const s = stateWith([liveTab('t1', '', 'https://a.example/')]);
    ung(s).tabIds = [];
    ws(s).inactiveTabIds.push('t1');
    const origin = { groupId: 'gone', title: 'G', color: 'blue', kind: 'normal', index: 0, neverSleep: true, view: { layout: 'grid', size: 'L' } };
    Object.assign(s.tabs['t1']!, { status: 'inactive', origin });
    const parsed = parse(s);
    expect(parsed.ok && parsed.backup.state.tabs['t1']!.origin).toEqual(origin);
    Object.assign(s.tabs['t1']!, { origin: { ...origin, view: { layout: 'huge', size: 'L' } } });
    expect(parse(s).ok).toBe(false);
  });
});

describe('the dimming, opacity and suggestion settings', () => {
  const gone = ['googleSuggestions', 'wallpaperDim', 'panelOpacity'] as const;

  it('a 0.1.0 backup without the new settings imports with their defaults', () => {
    const old = JSON.parse(serializeBackup(stateWith([])));
    for (const k of gone) delete old.state.settings[k];
    const parsed = parseBackup(JSON.stringify(old));
    expect(parsed.ok && parsed.backup.state.settings).toMatchObject({ googleSuggestions: true, wallpaperDim: 45, panelOpacity: 85 });
  });

  it('out-of-range dim and opacity are refused by updateSettings', () => {
    const s = stateWith([]);
    expect(updateSettings(s, { type: 'updateSettings', patch: { wallpaperDim: 95 } })).toBe(false);
    expect(updateSettings(s, { type: 'updateSettings', patch: { panelOpacity: 39 } })).toBe(false);
    expect(updateSettings(s, { type: 'updateSettings', patch: { panelOpacity: 60 } })).toBe(true);
  });

  it('fillSettings adds only the missing keys, to a state or to a backup, and ignores non-objects', () => {
    const state = { settings: { wallpaperDim: 10 } as Record<string, unknown> };
    fillSettings(state);
    expect(state.settings).toEqual({ googleSuggestions: true, wallpaperDim: 10, panelOpacity: 85 });
    const backup = { state: { settings: {} as Record<string, unknown> } };
    fillSettings(backup);
    expect(backup.state.settings).toEqual({ googleSuggestions: true, wallpaperDim: 45, panelOpacity: 85 });
    for (const junk of [null, undefined, 'x', 3, [], { settings: 'x' }, { state: null }]) expect(() => fillSettings(junk)).not.toThrow();
  });
});
