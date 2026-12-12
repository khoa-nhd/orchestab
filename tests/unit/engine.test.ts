import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../../src/core/defaults';
import type { AppState, Command, Settings, Tab } from '../../src/core/types';
import { Engine, LAST_SEEN } from '../../src/extension/engine';
import { APP, FakeApi, FakeStorage, mortal, NEWTAB, ORIGIN } from './fakeApi';
import { checkInvariants } from './invariants';

const MINUTE = 60_000;

function initial(settings: Partial<Settings> = {}): AppState {
  let k = 0;
  const s = createInitialState({ now: 0, newId: () => ['w1', 'u1'][k++]! });
  Object.assign(s.settings, { pinAppTab: false }, settings);
  return s;
}

/** Adds tiles to group u1, or to a normal group that is made when needed. */
function withTiles(s: AppState, ...tabs: (Partial<Tab> & { id: string })[]): AppState {
  for (const t of tabs) {
    const groupId = t.groupId ?? 'u1';
    if (!s.groups[groupId]) {
      s.groups[groupId] = { ...structuredClone(s.groups.u1!), id: groupId, kind: 'normal', title: groupId, color: 'red', tabIds: [] };
      s.workspaces.w1!.boards.tabs[1]!.push({ kind: 'group', id: groupId });
    }
    s.tabs[t.id] = {
      url: `https://${t.id}.test/`, title: t.id, status: 'ghost', active: false, pinned: false, audible: false, dirty: false,
      neverSleep: false, lastActiveAt: Date.now(), ...t, groupId,
    };
    s.groups[groupId]!.tabIds.push(t.id);
  }
  checkInvariants(s);
  return s;
}

function world(setup: (api: FakeApi) => void = () => {}, state: AppState | null = initial(), storage = new FakeStorage()) {
  const api = new FakeApi();
  if (state) storage.local.data.state = structuredClone(state);
  setup(api);
  const engine = new Engine(api, storage);
  api.engine = engine;
  const read = () => storage.local.data.state as AppState;
  return {
    api, storage, engine, state: read,
    tiles: () => Object.values(read().tabs),
    tile: (chromeTabId: number) => Object.values(read().tabs).find((t) => t.chromeTabId === chromeTabId && t.status !== 'ghost'),
    dispatch: (c: Command, sender?: Parameters<Engine['dispatch']>[1]) => engine.dispatch(c, sender),
    session: () => storage.session.data as Record<string, any>,
    notices: () => ((storage.session.data.notices ?? []) as { message: string }[]).map((n) => n.message),
    count: (call: string) => api.calls.filter((c) => c.startsWith(call)).length,
  };
}

async function started(...args: Parameters<typeof world>) {
  const w = world(...args);
  await w.engine.reconcile();
  return w;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('queue', () => {
  it('serialises concurrent dispatches without losing either', async () => {
    const w = await started();
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: `G${i}` })));
    expect(results).toEqual(Array(12).fill({ notices: [] }));
    expect(Object.values(w.state().groups).map((g) => g.title).sort()).toEqual(['Ungrouped', ...Array.from({ length: 12 }, (_, i) => `G${i}`)].sort());
    checkInvariants(w.state());
  });

  it('does not duplicate a tab when onCreated fires before create resolves', async () => {
    const w = await started((api) => { api.add(1, { active: true }); });
    let reconciled: Promise<void> | undefined;
    w.api.after.createTab = async () => {
      reconciled = w.engine.reconcile(); // what onCreated does, while the dispatch still waits for create
      await new Promise((r) => { setTimeout(r, 150); });
    };
    await w.dispatch({ type: 'openUrl', url: 'https://new.test/' });
    await reconciled;
    const tiles = w.tiles().filter((t) => t.url === 'https://new.test/');
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({ status: 'open', chromeTabId: w.api.chrome.tabs.at(-1)!.chromeTabId, windowId: 1 });
    w.api.settle();
    await w.engine.reconcile();
    expect(w.tiles()).toHaveLength(2);
  });

  it('keeps going after a job fails, with a notice instead of a rejection', async () => {
    const w = await started((api) => { api.add(1); });
    w.api.before.tabs = () => { throw new Error('boom'); };
    const failed = await w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: 'Kept' });
    expect(failed.notices).toHaveLength(1);
    await expect(w.engine.reconcile()).resolves.toBeUndefined();
    await expect(w.engine.tick()).resolves.toBeUndefined();
    w.api.before = {};
    expect((await w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: 'Next' })).notices).toEqual([]);
    expect(Object.values(w.state().groups).map((g) => g.title).sort()).toEqual(['Kept', 'Next', 'Ungrouped']);
  });

  it('a command that throws becomes a notice and changes nothing', async () => {
    const w = await started();
    const before = structuredClone(w.state());
    const r = await w.dispatch({ type: 'closeTabs', tabIds: 5 } as unknown as Command);
    expect(r.notices).toHaveLength(1);
    expect(w.state()).toEqual(before);
  });

  it('says whether a command was taken in and stored, whatever else there is to say', async () => {
    const w = await started((api) => { api.add(1); });
    await w.dispatch({ type: 'createWidget', workspaceId: 'w1', board: 'tabs', kind: 'note' });
    const { id } = Object.values(w.state().widgets)[0]!;
    const save = (text: string, to = id) => w.dispatch({ type: 'updateWidget', id: to, patch: { text } });
    expect(await save('one')).toEqual({ notices: [] });
    expect(await save('one')).toEqual({ notices: [] }); // it has it already
    expect((await save('one', 'gone')).refused).toBe(true);
    expect((await w.dispatch({ type: 'updateWidget', id, patch: { text: 5 } })).refused).toBe(true);
    expect((await w.dispatch({ type: 'addLinks', widgetId: id, links: [{ url: 'https://x.test/', title: '' }], index: 0 })).refused).toBe(true);

    w.api.before.tabs = () => { throw new Error('boom'); };
    const unrelated = await save('two');
    expect(unrelated.notices).toHaveLength(1);
    expect(unrelated.refused).toBeUndefined();
    expect(w.state().widgets[id]).toMatchObject({ text: 'two' });
    w.api.before = {};
    w.storage.local.refuse = () => true;
    expect((await save('three')).refused).toBe(true);
    expect((await save('two')).refused).toBeUndefined(); // stored before
  });

  it('makes no Chrome call for a change it could not store', async () => {
    const w = await started((api) => { api.add(1); api.add(1); });
    w.storage.local.refuse = () => true;
    const { notices } = await w.dispatch({ type: 'closeTabs', tabIds: [w.tiles()[0]!.id] });
    expect(notices).toHaveLength(1);
    expect(w.count('closeTab')).toBe(0);
    w.storage.local.refuse = () => false;
    await w.engine.reconcile();
    expect(w.tiles()).toHaveLength(2);
  });
});

describe('stored state', () => {
  it('first run imports open tabs and saves the state', async () => {
    const storage = new FakeStorage();
    const w = await started((api) => { api.add(1, { title: 'Hello', active: true }); }, null, storage);
    expect(w.tiles().map((t) => t.title)).toEqual(['Hello']);
    expect(w.state().settings.pinAppTab).toBe(true);
    checkInvariants(w.state());
  });

  it.each<[string, unknown]>([
    ['not an object', 'garbage'],
    ['a broken shape', { version: 1, tabs: 'x' }],
    ['dangling references', { ...initial(), activeWorkspaceId: 'nope' }],
  ])('keeps a copy of corrupt state before starting fresh (%s)', async (_name, corrupt) => {
    const w = world((api) => { api.add(1); }, null);
    w.storage.local.data.state = corrupt;
    await w.engine.reconcile();
    const [key] = Object.keys(w.storage.local.data).filter((k) => /^state\.corrupt\.\d+$/.test(k));
    expect(w.storage.local.data[key!]).toEqual(corrupt);
    const order = w.storage.local.writes.map((x) => Object.keys(x)[0]);
    expect(order[0]).toBe(key);
    expect(order).toContain('state');
    checkInvariants(w.state());
    expect(w.tiles()).toHaveLength(1);
    expect(w.notices()).toHaveLength(1);
    await w.engine.reconcile();
    expect(Object.keys(w.storage.local.data).filter((k) => k.startsWith('state.corrupt.'))).toHaveLength(1); // one copy only
  });

  it('loads a stored 0.1.0 state without the new settings, keeps it (not "could not be read"), and fills the defaults', async () => {
    const old = initial() as any;
    for (const k of ['googleSuggestions', 'wallpaperDim', 'panelOpacity']) delete old.settings[k];
    const w = world(() => {}, null);
    w.storage.local.data.state = old;
    await w.engine.reconcile();
    expect(Object.keys(w.storage.local.data).filter((k) => k.startsWith('state.corrupt.'))).toHaveLength(0);
    expect(w.notices()).toHaveLength(0);
    await w.dispatch({ type: 'updateSettings', patch: { clock: '12h' } }); // the first save of what the engine kept
    expect(w.state().settings).toMatchObject({ googleSuggestions: true, wallpaperDim: 45, panelOpacity: 85 });
  });

  it('never overwrites corrupt state without that copy', async () => {
    const w = world(() => {}, null);
    w.storage.local.data.state = 'garbage';
    w.storage.local.refuse = (items) => Object.keys(items).some((k) => k.startsWith('state.corrupt'));
    await w.engine.reconcile();
    await w.dispatch({ type: 'createWorkspace', name: 'X' });
    expect(w.storage.local.data.state).toBe('garbage');
  });
});

describe('session', () => {
  it('turns the tiles of the last session into ghosts exactly once, before anything is ingested', async () => {
    const id = 42;
    const s = withTiles(initial(), { id: 'old', status: 'open', chromeTabId: id, windowId: 1, active: true });
    const w = await started((api) => { api.add(1, { chromeTabId: id, url: 'https://other.test/' }); }, s);
    expect(w.state().tabs.old).toMatchObject({ status: 'ghost', url: 'https://old.test/' });
    expect(w.tile(id)).toMatchObject({ url: 'https://other.test/' });
    const again = new Engine(w.api, w.storage); // the worker was restarted, the browser was not
    w.api.engine = again;
    await again.reconcile();
    expect(w.tile(id)).toMatchObject({ url: 'https://other.test/', status: 'open' });
    expect(w.tiles()).toHaveLength(2);
  });

  it('a dispatch that comes first starts the session too', async () => {
    const s = withTiles(initial(), { id: 'a', status: 'open', chromeTabId: 999, windowId: 9 });
    const w = world((api) => { api.add(1, { url: 'https://a.test/', chromeTabId: 1 }); }, s);
    await w.dispatch({ type: 'openTab', tabId: 'a' });
    expect(w.tiles()).toHaveLength(1);
    expect(w.state().tabs.a).toMatchObject({ status: 'open', chromeTabId: 1, windowId: 1 });
    expect(w.count('createTab')).toBe(0);
    expect(w.session()).toMatchObject({ started: true });
  });

  it('puts restored tabs to sleep after a browser start, except the visible one', async () => {
    const s = withTiles(initial(), { id: 'a' }, { id: 'b' }, { id: 'c' });
    const w = world((api) => {
      for (const id of ['a', 'b', 'c']) api.add(1, { url: `https://${id}.test/`, active: id === 'b' });
    }, s);
    w.engine.browserStarted();
    await w.engine.reconcile();
    expect(Object.values(w.state().tabs).map((t) => `${t.id} ${t.status}`).sort()).toEqual(['a asleep', 'b open', 'c asleep']);
    expect(w.tiles().every((t) => w.api.chrome.tab(t.chromeTabId!))).toBe(true);
    expect(w.notices()).toEqual([]);
  });

  it('leaves restored tabs awake after a browser start when sleep is turned off', async () => {
    const s = withTiles(initial({ sleepEnabled: false }), { id: 'a' }, { id: 'b' });
    const w = world((api) => {
      for (const id of ['a', 'b']) api.add(1, { url: `https://${id}.test/`, active: id === 'b' });
    }, s);
    w.engine.browserStarted();
    await w.engine.reconcile();
    expect(Object.values(w.state().tabs).map((t) => `${t.id} ${t.status}`).sort()).toEqual(['a open', 'b open']);
    expect(w.count('discardTab')).toBe(0);
  });

  it('sleeps restored tabs when a dispatch runs before the browser start is reported', async () => {
    const w = world((api) => { api.add(1, { url: 'https://a.test/' }); api.add(1, { active: true }); }, withTiles(initial(), { id: 'a' }));
    const first = w.dispatch({ type: 'createWorkspace', name: 'X' });
    w.engine.browserStarted();
    await first;
    expect(w.state().tabs.a!.status).toBe('asleep');
  });

  it('sleeps restored tabs when the browser start is reported late', async () => {
    const w = await started((api) => { api.add(1, { active: true }); }, withTiles(initial(), { id: 'a' }));
    w.engine.browserStarted();
    w.api.add(1, { url: 'https://a.test/' });
    await w.engine.reconcile();
    await w.engine.reconcile(); // Chrome now reports it discarded
    expect(w.state().tabs.a!.status).toBe('asleep');
  });

  it('remembers a browser start in the session even if the worker is killed before its first job', async () => {
    const w = world((api) => { api.add(1, { url: 'https://a.test/' }); api.add(1, { active: true }); }, withTiles(initial(), { id: 'a' }));
    const body = mortal(w.api, w.storage, 1, 'after the write');
    new Engine(body.api, body.storage).browserStarted();
    await vi.waitFor(() => expect(body.isDead()).toBe(true));
    expect(w.session()).toEqual({ sleepRestored: true });
    await w.engine.reconcile();
    await w.engine.reconcile();
    expect(w.state().tabs.a!.status).toBe('asleep');
  });

  it('puts nothing to sleep after an install, update or reload', async () => {
    const w = await started((api) => { api.add(1, { url: 'https://a.test/' }); api.add(1, { active: true }); }, withTiles(initial(), { id: 'a' }));
    expect(w.state().tabs.a!.status).toBe('open');
    expect(w.count('discardTab')).toBe(0);
  });

  it('a tab Chrome restores after the 60 s of startup still takes the tile that waited for it', async () => {
    const w = await started((api) => { api.add(1, { active: true }); }, withTiles(initial(), { id: 'a' }, { id: 'b' }));
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 59_000);
    w.api.add(1, { url: 'https://a.test/' });
    await w.engine.reconcile();
    expect(w.state().tabs.a!.status).toBe('open');
    vi.mocked(Date.now).mockImplementation(() => real() + 61_000);
    w.api.add(1, { url: 'https://b.test/' });
    await w.engine.reconcile();
    expect(w.state().tabs.b!.status).toBe('open'); // no twin of the waiting tile
    expect(w.tiles()).toHaveLength(3);
    w.api.add(1, { url: 'https://b.test/' }); // a second tab with that address is a new tile: the waiting one is taken
    await w.engine.reconcile();
    expect(w.tiles()).toHaveLength(4);
  });
});

describe('reconcile', () => {
  it('an event leads to one reconcile 100 ms after the last of them', async () => {
    const w = await started();
    const reconcile = vi.spyOn(w.engine, 'reconcile');
    const t0 = Date.now();
    w.api.add(1);
    await new Promise((r) => { setTimeout(r, 60); });
    const id = w.api.add(1);
    await vi.waitFor(() => expect(w.tile(id)).toBeDefined());
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(155);
  });

  it('a stream of events cannot put a reconcile off for ever', async () => {
    const w = await started();
    const id = w.api.add(1);
    const timer = setInterval(() => w.engine.schedule(), 30);
    await vi.waitFor(() => expect(w.tile(id)).toBeDefined(), 3000);
    clearInterval(timer);
  });

  it('a tab the user closes leaves an undo entry; the tabs of a closing window stay as ghosts', async () => {
    const w = await started((api) => { for (let i = 0; i < 3; i++) api.add(1); });
    const [a, b, c] = w.tiles();
    w.api.userClose(a!.chromeTabId!);
    w.api.userClose(b!.chromeTabId!, true);
    w.api.userClose(c!.chromeTabId!, true);
    await w.engine.reconcile();
    expect(w.state().tabs[a!.id]).toBeUndefined();
    expect(w.state().undo).toHaveLength(1);
    expect([b, c].map((t) => w.state().tabs[t!.id]!.status)).toEqual(['ghost', 'ghost']);
  });

  it('a close that Chrome reports after the snapshot still removes the tile', async () => {
    const w = await started((api) => { api.add(1); api.add(1); });
    const gone = w.tiles()[0]!;
    w.api.chrome.close(gone.chromeTabId!);
    const job = w.engine.reconcile();
    setTimeout(() => w.engine.onTabRemoved(gone.chromeTabId!, false), 60);
    await job;
    await w.engine.reconcile();
    expect(w.state().tabs[gone.id]).toBeUndefined();
    expect(w.state().undo).toHaveLength(1);
  });

  it('a tab that is merely missing becomes a ghost and reconnects', async () => {
    const w = await started((api) => { api.add(1); api.add(1); });
    const all = w.api.chrome.tabs;
    w.api.chrome.tabs = all.slice(0, 1);
    await w.engine.reconcile();
    expect(w.tiles().map((t) => t.status).sort()).toEqual(['ghost', 'open']);
    w.api.chrome.tabs = all;
    await w.engine.reconcile();
    expect(w.tiles().map((t) => t.status)).toEqual(['open', 'open']);
  });

  it('follows a replaced id, whether Chrome reports it before, during or after the query', async () => {
    const w = await started((api) => { api.add(1); });
    const [tile] = w.tiles();
    w.api.replace(tile!.chromeTabId!);
    await w.engine.reconcile();
    expect(w.tiles()).toMatchObject([{ id: tile!.id, status: 'open', chromeTabId: w.api.chrome.tabs[0]!.chromeTabId }]);

    w.api.after.tabs = () => { // the list was made before the replacement, and arrives after it
      w.api.after = {};
      w.api.replace(w.api.chrome.tabs[0]!.chromeTabId);
    };
    await w.engine.reconcile();
    await w.engine.reconcile();
    expect(w.tiles()).toMatchObject([{ id: tile!.id, status: 'open', chromeTabId: w.api.chrome.tabs[0]!.chromeTabId }]);

    const old = w.api.chrome.tabs[0]!.chromeTabId;
    const added = w.api.chrome.newTabId();
    w.api.chrome.tabs[0]!.chromeTabId = added;
    const job = w.engine.reconcile();
    setTimeout(() => w.engine.onTabReplaced(added, old), 60);
    await job;
    await w.engine.reconcile();
    expect(w.tiles()).toMatchObject([{ id: tile!.id, status: 'open', chromeTabId: added }]);
    expect(w.state().undo).toEqual([]);
  });

  it('never shows its own pages, New Tab pages or tabs without an address', async () => {
    const w = await started((api) => {
      api.add(1, { url: APP });
      api.add(1, { url: `${ORIGIN}/newtab.html` });
      api.add(1, { url: NEWTAB });
      api.add(1, { url: 'about:blank' });
      const typed = api.add(1, { url: NEWTAB });
      api.pending.set(typed, 'https://typed.test/');
      const opening = api.add(1, { url: '' });
      api.pending.set(opening, NEWTAB);
      const app = api.add(1, { url: '' });
      api.pending.set(app, APP);
    });
    expect(w.tiles()).toEqual([]);
  });

  it('imports a tab that is still loading under the address it loads', async () => {
    const w = await started((api) => { api.pending.set(api.add(1, { url: '', title: '' }), 'https://slow.test/'); });
    expect(w.tiles()).toMatchObject([{ url: 'https://slow.test/' }]);
    w.api.settle();
    await w.engine.reconcile();
    expect(w.tiles()).toMatchObject([{ url: 'https://slow.test/', status: 'open' }]);
  });

  it('a tile keeps its tab while that tab is blank and loading, and loses it on the New Tab page', async () => {
    const w = await started((api) => { api.add(1); });
    const { id, chromeTabId, url } = w.tiles()[0]!;
    Object.assign(w.api.chrome.tab(chromeTabId!), { url: 'about:blank', title: '' });
    w.api.pending.set(chromeTabId!, '');
    vi.spyOn(w.api, 'tabs').mockImplementationOnce(async () => [{
      id: chromeTabId!, windowId: 1, index: 0, url: 'about:blank', title: '', active: false, pinned: false, audible: false,
      discarded: false, groupId: -1, loading: true, autoDiscardable: true,
    }]);
    await w.engine.reconcile();
    expect(w.state().tabs[id]).toMatchObject({ status: 'open', chromeTabId, url });
    w.api.navigate(chromeTabId!, NEWTAB);
    await w.engine.reconcile();
    expect(w.state().tabs[id]).toMatchObject({ status: 'ghost', url });
    expect(w.state().tabs[id]!.chromeTabId).toBeUndefined();
  });
});

describe('never sleep in Chrome', () => {
  const awake = (w: { api: FakeApi }, chromeTabId: number) => w.api.keptAwake.has(chromeTabId);

  it('tells Chrome not to discard a Never sleep tab, and gives the default back when it is turned off', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles().find((t) => !t.active)!;
    await w.dispatch({ type: 'setNeverSleep', tabIds: [tile.id], value: true });
    expect(awake(w, tile.chromeTabId!)).toBe(true);
    expect(w.session().awake).toEqual([tile.chromeTabId]);
    await w.dispatch({ type: 'setNeverSleep', tabIds: [tile.id], value: false });
    expect(awake(w, tile.chromeTabId!)).toBe(false);
    expect(w.session().awake).toEqual([]);
  });

  it('covers the tabs of a Never sleep group and of the listed sites, including a tab that arrives at one', async () => {
    const w = await started((api) => { api.add(1, { active: true, url: 'https://a.test/' }); api.add(1, { url: 'https://mail.google.com/' }); });
    const group = w.tiles()[0]!.groupId;
    await w.dispatch({ type: 'updateSettings', patch: { neverSleepDomains: ['google.com'] } });
    const mail = w.tiles().find((t) => t.url.includes('google'))!;
    const other = w.tiles().find((t) => t.url.includes('a.test'))!;
    expect(awake(w, mail.chromeTabId!)).toBe(true);
    expect(awake(w, other.chromeTabId!)).toBe(false);
    w.api.navigate(other.chromeTabId!, 'https://docs.google.com/');
    await w.engine.reconcile();
    expect(awake(w, other.chromeTabId!)).toBe(true);
    await w.dispatch({ type: 'updateSettings', patch: { neverSleepDomains: [] } });
    expect(awake(w, mail.chromeTabId!)).toBe(false);
    await w.dispatch({ type: 'updateGroup', id: group, patch: { neverSleep: true } });
    expect(awake(w, mail.chromeTabId!)).toBe(true);
  });

  it('keeps a Never sleep tab awake in Chrome after a manual sleep gives it a new id', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles().find((t) => !t.active)!;
    await w.dispatch({ type: 'setNeverSleep', tabIds: [tile.id], value: true });
    await w.dispatch({ type: 'sleepTabs', tabIds: [tile.id] });
    await w.engine.reconcile();
    const now = w.state().tabs[tile.id]!;
    expect(now.status).toBe('asleep');
    expect(now.chromeTabId).not.toBe(tile.chromeTabId);
    expect(awake(w, now.chromeTabId!)).toBe(true);
    expect(w.session().awake).toEqual([now.chromeTabId]);
  });

  it('leaves alone a tab that something else keeps awake', async () => {
    let other = 0;
    const w = await started((api) => { api.add(1, { active: true }); other = api.add(1); api.keptAwake.add(other); });
    const calls = w.count('updateTab');
    await w.engine.reconcile();
    expect(awake(w, other)).toBe(true);
    expect(w.count('updateTab')).toBe(calls);
    expect(w.session().awake).toEqual([]);
  });

  it('a tab that is gone before Chrome is told is no notice', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles().find((t) => !t.active)!;
    w.api.before.updateTab = () => { throw new Error(`No tab with id: ${tile.chromeTabId}.`); };
    const { notices } = await w.dispatch({ type: 'setNeverSleep', tabIds: [tile.id], value: true });
    expect(notices).toEqual([]);
  });
});

describe('effects', () => {
  it('activates the tab and focuses its window', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(2, { active: true }); api.add(2); });
    const tile = w.tiles().find((t) => !t.active)!;
    expect((await w.dispatch({ type: 'openTab', tabId: tile.id })).notices).toEqual([]);
    expect(w.api.chrome.tab(tile.chromeTabId!).active).toBe(true);
    expect(w.api.focused).toEqual([2]);
    expect(w.state().tabs[tile.id]!.active).toBe(true);
  });

  it('a tab that is already gone becomes a notice and a reconcile; the New Tab page stays open', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const newTab = w.api.add(1, { url: NEWTAB, active: true });
    const tile = w.tiles()[1]!;
    w.api.chrome.close(tile.chromeTabId!);
    const { notices } = await w.dispatch({ type: 'openTab', tabId: tile.id }, { chromeTabId: newTab, windowId: 1, mode: 'newtab' });
    expect(notices).toHaveLength(1);
    expect(w.state().tabs[tile.id]!.status).toBe('ghost');
    expect(w.api.chrome.tab(newTab)).toBeDefined();
  });

  it('turns a rejected discard into a notice', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    w.api.before.discardTab = () => { throw new Error('Cannot discard tab'); };
    const { notices } = await w.dispatch({ type: 'sleepTabs', tabIds: [tile.id] });
    expect(notices).toHaveLength(1);
    expect(w.state().tabs[tile.id]!.status).toBe('open');
  });

  it('a discard that changes the tab id keeps the tile on its tab, in its Chrome group', async () => {
    const w = await started((api) => {
      const ids = [api.add(1), api.add(1), api.add(1)];
      Object.assign(api.chrome.groupInfo(api.chrome.group(ids)), { title: 'Work' });
      api.add(1, { active: true });
    });
    const before = w.state();
    const g = Object.values(before.groups).find((x) => x.title === 'Work')!;
    const [a] = g.tabIds.map((id) => before.tabs[id]!);
    expect((await w.dispatch({ type: 'sleepTabs', tabIds: [a!.id] })).notices).toEqual([]);
    await w.engine.reconcile();
    const now = w.state().tabs[a!.id]!;
    expect(now.status).toBe('asleep');
    expect(now.chromeTabId).not.toBe(a!.chromeTabId);
    expect(w.api.chrome.tab(now.chromeTabId!).chromeGroupId).not.toBe(-1);
    expect(w.state().groups[g.id]!.tabIds).toEqual(g.tabIds);
    expect(w.tiles()).toHaveLength(4);
    expect(w.session().sync.membership[now.chromeTabId!]).toBeGreaterThan(0);
    expect(w.session().sync.membership[a!.chromeTabId!]).toBeUndefined();
  });

  it('does not discard a tab that Chrome has activated meanwhile', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    w.api.chrome.activate(tile.chromeTabId!);
    const { notices } = await w.dispatch({ type: 'sleepTabs', tabIds: [tile.id] });
    expect(notices).toEqual(["The active tab can't be put to sleep"]);
    expect(w.count('discardTab')).toBe(0);
    expect(w.state().tabs[tile.id]!.status).toBe('open');
  });

  it('does not discard a tab that has not got to its page yet', async () => {
    const w = await started((api) => { api.add(1, { active: true }); });
    await w.dispatch({ type: 'openUrl', url: 'https://slow.test/' });
    w.api.chrome.activate(w.tiles()[0]!.chromeTabId!);
    await w.engine.reconcile();
    const slow = w.tiles()[1]!;
    const { notices } = await w.dispatch({ type: 'sleepTabs', tabIds: [slow.id] });
    expect(notices).toHaveLength(1);
    expect(w.count('discardTab')).toBe(0);
    expect(w.state().tabs[slow.id]!.status).toBe('open');
  });

  it('a tab that cannot be created leaves a ghost and a notice', async () => {
    const w = await started((api) => { api.add(1, { active: true }); });
    w.api.before.createTab = () => { throw new Error('Illegal URL'); };
    const { notices } = await w.dispatch({ type: 'openUrl', url: 'https://x.test/' });
    expect(notices).toHaveLength(1);
    expect(w.tiles().find((t) => t.url === 'https://x.test/')).toMatchObject({ status: 'ghost', active: false });
  });

  it('opens a tab in the sending window, or in the last one when that window is gone', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(2, { active: true }); });
    await w.dispatch({ type: 'openUrl', url: 'https://x.test/' }, { chromeTabId: 5, windowId: 2, mode: 'app' });
    expect(w.api.chrome.tabs.at(-1)!.windowId).toBe(2);
    await w.dispatch({ type: 'openUrl', url: 'https://y.test/' }, { chromeTabId: 5, windowId: 77, mode: 'app' });
    expect(w.api.chrome.tabs.at(-1)!.windowId).toBe(1);
  });

  it('opens a window when there is none', async () => {
    const w = await started();
    await w.dispatch({ type: 'openUrl', url: 'https://x.test/' });
    expect(w.count('createWindow')).toBe(1);
    expect(w.tiles()).toMatchObject([{ status: 'open', windowId: 900 }]);
  });

  it('uses the New Tab page for a link and keeps the tile on it until it has loaded', async () => {
    const w = await started((api) => { api.add(1); }, withTiles(initial(), { id: 'g' }));
    const newTab = w.api.add(1, { url: NEWTAB, active: true });
    await w.dispatch({ type: 'openTab', tabId: 'g' }, { chromeTabId: newTab, windowId: 1, mode: 'newtab' });
    expect(w.count('createTab')).toBe(0);
    expect(w.state().tabs.g).toMatchObject({ status: 'open', chromeTabId: newTab });
    w.api.pending.delete(newTab); // Chrome may not report the pending address at once
    await w.engine.reconcile();
    expect(w.state().tabs.g).toMatchObject({ status: 'open', chromeTabId: newTab, url: 'https://g.test/', title: 'g' });
    w.api.navigate(newTab, 'https://g.test/');
    await w.engine.reconcile();
    expect(w.tiles()).toHaveLength(2);
    w.api.navigate(newTab, NEWTAB); // and it is not protected for ever
    await w.engine.reconcile();
    expect(w.state().tabs.g!.status).toBe('ghost');
  });

  it('a New Tab page that cannot be navigated leaves a ghost and a notice', async () => {
    const w = await started((api) => { api.add(1); }, withTiles(initial(), { id: 'g' }));
    const newTab = w.api.add(1, { url: NEWTAB, active: true });
    w.api.before.updateTab = () => { throw new Error('No tab'); };
    const { notices } = await w.dispatch({ type: 'openTab', tabId: 'g' }, { chromeTabId: newTab, windowId: 1, mode: 'newtab' });
    expect(notices).toHaveLength(1);
    expect(w.state().tabs.g!.status).toBe('ghost');
    expect(w.state().tabs.g!.chromeTabId).toBeUndefined();
  });

  it('clicking an open tile on the New Tab page closes that page', async () => {
    const w = await started((api) => { api.add(1); });
    const newTab = w.api.add(1, { url: NEWTAB, active: true });
    await w.dispatch({ type: 'openTab', tabId: w.tiles()[0]!.id }, { chromeTabId: newTab, windowId: 1, mode: 'newtab' });
    expect(w.api.chrome.tabs.map((t) => t.chromeTabId)).not.toContain(newTab);
    expect(w.tiles()).toMatchObject([{ active: true }]);
  });

  it('ignores the tabs it closed itself until they have left the snapshot', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    vi.spyOn(w.api, 'closeTab').mockImplementation(async () => {}); // Chrome has not closed it yet
    await w.dispatch({ type: 'stashTabs', tabIds: [tile.id] });
    await w.engine.reconcile();
    expect(w.tiles()).toHaveLength(2);
    expect(w.state().tabs[tile.id]!.status).toBe('inactive');
    w.api.userClose(tile.chromeTabId!);
    await w.engine.reconcile();
    expect(w.state().tabs[tile.id]!.status).toBe('inactive');
    expect(w.state().undo).toEqual([]);
    expect(w.session().closing).toEqual({});
  });

  it('gives up on a tab that is still listed 5 s after it was closed, as after "Leave site?"', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    vi.spyOn(w.api, 'closeTab').mockImplementation(async () => {}); // the user keeps it
    await w.dispatch({ type: 'closeTabs', tabIds: [tile.id] });
    const real = Date.now;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => real() + 4000);
    await w.engine.reconcile();
    expect(w.tile(tile.chromeTabId!)).toBeUndefined();
    now.mockImplementation(() => real() + 5100);
    await w.engine.reconcile();
    expect(w.tile(tile.chromeTabId!)).toMatchObject({ status: 'open', url: tile.url });
    expect(w.tiles()).toHaveLength(2);
    now.mockImplementation(() => real() + 5200);
    await w.engine.reconcile();
    expect(w.tiles()).toHaveLength(2);
    w.api.userClose(tile.chromeTabId!); // and from now on it is a tab like any other
    await w.engine.reconcile();
    expect(w.tiles()).toHaveLength(1);
  });

  it('looks again by itself when those 5 s are over', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    vi.spyOn(w.api, 'closeTab').mockImplementation(async () => {});
    await w.dispatch({ type: 'closeTabs', tabIds: [tile.id] });
    await vi.waitFor(() => expect(w.tile(tile.chromeTabId!)).toBeDefined(), 8000);
  }, 10_000);

  it('gives up at once on a closed tab that shows another page', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    vi.spyOn(w.api, 'closeTab').mockImplementation(async () => {});
    await w.dispatch({ type: 'stashTabs', tabIds: [tile.id] });
    w.api.navigate(tile.chromeTabId!, 'https://next.test/');
    await w.engine.reconcile();
    expect(w.tile(tile.chromeTabId!)).toMatchObject({ url: 'https://next.test/' });
    expect(w.state().tabs[tile.id]!.status).toBe('inactive');
  });

  it('a tab that the worker was killed before closing gets a tile again', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    vi.spyOn(w.api, 'closeTab').mockImplementation(() => new Promise(() => {}));
    void w.dispatch({ type: 'closeTabs', tabIds: [tile.id] });
    await vi.waitFor(() => expect(Object.keys(w.session().closing)).toEqual([String(tile.chromeTabId)]));
    const restarted = new Engine(w.api, w.storage);
    w.api.engine = restarted;
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 5100);
    await restarted.reconcile();
    expect(w.tile(tile.chromeTabId!)).toMatchObject({ url: tile.url });
  });

  it('asks Chrome for all tabs a fixed number of times, however many tabs it puts to sleep', async () => {
    const asked = async (n: number) => {
      const w = await started((api) => { api.add(1, { active: true }); for (let i = 1; i < n; i++) api.add(1); });
      const before = w.api.tabQueries;
      const tabIds = w.tiles().filter((t) => !t.active).map((t) => t.id);
      expect((await w.dispatch({ type: 'sleepTabs', tabIds })).notices).toEqual([]);
      const queries = w.api.tabQueries - before;
      expect(w.count('discardTab')).toBe(n - 1);
      expect(w.tiles().filter((t) => t.status === 'asleep')).toHaveLength(n - 1);
      return queries;
    };
    const few = await asked(3);
    expect(few).toBeLessThanOrEqual(3);
    expect(await asked(400)).toBe(few);
  }, 60_000);

  it('spares a tab that is activated while others are put to sleep', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); api.add(1); });
    const [, b, c] = w.tiles();
    w.api.after.discardTab = () => {
      w.api.after = {};
      w.api.chrome.activate(c!.chromeTabId!);
      w.engine.onTabActivated(c!.chromeTabId!);
    };
    const { notices } = await w.dispatch({ type: 'sleepTabs', tabIds: [b!.id, c!.id] });
    expect(notices).toEqual(["The active tab can't be put to sleep"]);
    expect(w.count('discardTab')).toBe(1);
    expect(w.state().tabs[c!.id]!.status).toBe('open');
  });

  it('closing a tab that is already gone gives a notice', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); });
    const tile = w.tiles()[1]!;
    w.api.chrome.close(tile.chromeTabId!);
    const { notices } = await w.dispatch({ type: 'closeTabs', tabIds: [tile.id] });
    expect(notices).toHaveLength(1);
    expect(w.state().tabs[tile.id]).toBeUndefined();
  });

  it('opens an app tab before it closes the last tabs of a window', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(1); api.add(2, { active: true }); api.add(2); });
    const ids = w.tiles().filter((t) => t.windowId === 1).map((t) => t.id);
    const other = w.tiles().find((t) => t.windowId === 2)!;
    await w.dispatch({ type: 'stashTabs', tabIds: [...ids, other.id] });
    expect(w.api.calls.findIndex((c) => c.startsWith('createTab'))).toBeLessThan(w.api.calls.findIndex((c) => c.startsWith('closeTab')));
    expect(w.count('createTab')).toBe(1);
    const left = w.api.chrome.tabs;
    expect(left.filter((t) => t.windowId === 1).map((t) => w.api.pending.get(t.chromeTabId))).toEqual([APP]);
    expect(left.filter((t) => t.windowId === 2)).toHaveLength(1);
  });

  it('closes nothing in a window that would be left empty when the app tab cannot be opened', async () => {
    const w = await started((api) => { api.add(1, { active: true }); });
    w.api.before.createTab = () => { throw new Error('no'); };
    const { notices } = await w.dispatch({ type: 'stashTabs', tabIds: [w.tiles()[0]!.id] });
    expect(notices.length).toBeGreaterThan(0);
    expect(w.api.chrome.tabs).toHaveLength(1);
    expect(w.tiles().map((t) => t.status).sort()).toEqual(['inactive', 'open']);
  });
});

describe('Chrome groups', () => {
  const grouped = (api: FakeApi, title: string, n = 2, windowId = 1) => {
    const g = api.chrome.group(Array.from({ length: n }, () => api.add(windowId)));
    Object.assign(api.chrome.groupInfo(g), { title, color: 'green' });
    return g;
  };
  const byTitle = (s: AppState, title: string) => Object.values(s.groups).filter((g) => g.title === title);

  it('adopts the groups in Chrome', async () => {
    const w = await started((api) => { grouped(api, 'Work'); api.add(1, { active: true }); });
    const [g, ...rest] = byTitle(w.state(), 'Work');
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ color: 'green' });
    expect(g!.tabIds).toHaveLength(2);
  });

  it('makes a Chrome group with the title, color and order of the app group, once', async () => {
    const w = await started((api) => { for (let i = 0; i < 4; i++) api.add(1, { active: i === 3 }); });
    const [a, b, c] = w.tiles().map((t) => t.id);
    await w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: 'New', color: 'pink', tabIds: [c!, a!, b!] });
    expect(w.api.chrome.groups).toMatchObject([{ title: 'New', color: 'pink' }]);
    const at = (id: string) => w.state().tabs[id]!.chromeTabId!;
    expect(w.api.chrome.members(w.api.chrome.groups[0]!.chromeGroupId)).toEqual([at(c!), at(a!), at(b!)]);
    expect(w.state().groups[w.state().tabs[a!]!.groupId]!.tabIds).toEqual([c, a, b]);
    const calls = w.api.calls.length;
    await w.engine.reconcile();
    await w.engine.reconcile();
    expect(w.api.calls).toHaveLength(calls);
    expect(byTitle(w.state(), 'New')).toHaveLength(1);
  });

  it('keeps hidden tabs of a group out of the way when it orders the others', async () => {
    const w = await started((api) => {
      const ids = [api.add(1), api.add(1, { url: NEWTAB }), api.add(1), api.add(1)];
      Object.assign(api.chrome.groupInfo(api.chrome.group(ids)), { title: 'Work' });
      api.add(1, { active: true });
    });
    const g = byTitle(w.state(), 'Work')[0]!;
    const [a, b, c] = g.tabIds;
    await w.dispatch({ type: 'moveTabs', tabIds: [c!], groupId: g.id, index: 0 });
    const at = (id: string) => w.state().tabs[id]!.chromeTabId!;
    const members = w.api.chrome.members(w.api.chrome.groups[0]!.chromeGroupId);
    expect(members.filter((id) => w.tile(id))).toEqual([at(c!), at(a!), at(b!)]);
    expect(members).toHaveLength(4);
  });

  it('follows a rename and a regroup in Chrome', async () => {
    const w = await started((api) => { grouped(api, 'Work', 3); api.add(1, { active: true }); });
    const g = byTitle(w.state(), 'Work')[0]!;
    const chromeGroup = w.api.chrome.groups[0]!;
    chromeGroup.title = 'Renamed';
    w.api.chrome.ungroup([w.state().tabs[g.tabIds[0]!]!.chromeTabId!]);
    await w.engine.reconcile();
    expect(w.state().groups[g.id]).toMatchObject({ title: 'Renamed' });
    expect(w.state().groups[g.id]!.tabIds).toEqual(g.tabIds.slice(1));
    expect(w.state().groups.u1!.tabIds).toContain(g.tabIds[0]);
  });

  it('retries a refused change after 500 ms without losing the app side', async () => {
    const w = await started((api) => { for (let i = 0; i < 3; i++) api.add(1, { active: i === 2 }); });
    const [a] = w.tiles();
    let refusals = 0;
    w.api.before.groupTabs = () => {
      if (refusals++ === 0) throw new Error('Tabs cannot be edited right now (user may be dragging a tab).');
    };
    const { notices } = await w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: 'Drag', tabIds: [a!.id] });
    expect(notices).toEqual([]); // the user is only dragging a tab
    const failedAt = Date.now();
    const groupId = w.state().tabs[a!.id]!.groupId;
    expect(w.state().groups[groupId]!.title).toBe('Drag');
    await vi.waitFor(() => expect(w.api.chrome.groups).toMatchObject([{ title: 'Drag' }]), 3000);
    expect(Date.now() - failedAt).toBeLessThan(1500);
    await w.engine.reconcile();
    expect(w.state().tabs[a!.id]!.groupId).toBe(groupId);
    expect(byTitle(w.state(), 'Drag')).toHaveLength(1);
  });

  it('a Chrome group that could not be titled does not rename the app group or get a second one', async () => {
    const w = await started((api) => { for (let i = 0; i < 3; i++) api.add(1, { active: i === 2 }); });
    const [a] = w.tiles();
    let refusals = 0;
    w.api.before.updateGroup = () => { if (refusals++ === 0) throw new Error('No'); };
    const { notices } = await w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: 'Mine', color: 'purple', tabIds: [a!.id] });
    expect(notices).toHaveLength(1);
    await w.engine.reconcile();
    await w.engine.reconcile();
    expect(w.api.chrome.groups).toMatchObject([{ title: 'Mine', color: 'purple' }]);
    expect(Object.values(w.state().groups).map((g) => g.title).sort()).toEqual(['Mine', 'Ungrouped']);
    expect(w.state().groups[w.state().tabs[a!.id]!.groupId]!.title).toBe('Mine');
  });

  it('collapses the groups of other workspaces when the workspace changes, but never over an active tab', async () => {
    const w = await started((api) => {
      grouped(api, 'Work');
      const g = grouped(api, 'Reading');
      api.chrome.group([api.add(1, { url: NEWTAB })], g, 1);
      api.add(1);
    });
    const reading = w.api.chrome.groups.find((g) => g.title === 'Reading')!;
    const newTab = w.api.chrome.tabs.find((t) => t.url === NEWTAB)!;
    w.api.chrome.activate(newTab.chromeTabId); // a hidden tab: it has no tile
    await w.dispatch({ type: 'createWorkspace', name: 'Other' });
    const other = w.state().workspaceOrder[1]!;
    await w.dispatch({ type: 'selectWorkspace', id: other });
    const collapsed = () => Object.fromEntries(w.api.chrome.groups.map((g) => [g.title, g.collapsed]));
    expect(collapsed()).toEqual({ Work: true, Reading: false });
    expect(w.api.chrome.members(reading.chromeGroupId)).toContain(newTab.chromeTabId);
    await w.dispatch({ type: 'selectWorkspace', id: 'w1' });
    expect(collapsed()).toEqual({ Work: false, Reading: false });
  });

  it('does nothing while sync is off; turning it on makes the app win', async () => {
    const w = await started((api) => { const g = grouped(api, 'Chrome name'); expect(g).toBeGreaterThan(0); api.add(1, { active: true }); },
      initial({ syncChromeGroups: false }));
    expect(byTitle(w.state(), 'Chrome name')).toEqual([]);
    const [a, b, c] = w.tiles().map((t) => t.id);
    await w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: 'App name', color: 'cyan', tabIds: [c!] });
    expect(w.count('groupTabs')).toBe(0);
    await w.dispatch({ type: 'updateSettings', patch: { syncChromeGroups: true } });
    expect(w.api.chrome.groups.map((g) => g.title).sort()).toEqual(['App name', 'Chrome name']);
    expect(byTitle(w.state(), 'Chrome name')[0]!.tabIds).toEqual([a, b]); // Ungrouped tabs in a Chrome group are adopted
  });

  it('turning sync back on pushes what changed in the app and undoes what changed in Chrome', async () => {
    const w = await started((api) => { grouped(api, 'Work'); api.add(1, { active: true }); });
    const g = byTitle(w.state(), 'Work')[0]!;
    await w.dispatch({ type: 'updateSettings', patch: { syncChromeGroups: false } });
    w.api.chrome.ungroup([w.state().tabs[g.tabIds[0]!]!.chromeTabId!]);
    await w.engine.reconcile();
    await w.dispatch({ type: 'updateSettings', patch: { syncChromeGroups: true } });
    expect(w.state().groups[g.id]!.tabIds).toEqual(g.tabIds);
    expect(w.api.chrome.members(w.api.chrome.groups[0]!.chromeGroupId)).toHaveLength(2);
  });
});

describe('replaceState', () => {
  it('keeps the previous state, reconnects open tabs and puts nothing to sleep', async () => {
    const w = world((api) => { api.add(1, { url: 'https://a.test/', active: true }); api.add(1, { url: 'https://b.test/' }); });
    w.engine.browserStarted();
    await w.engine.reconcile();
    const before = structuredClone(w.state());
    const later = Date.now() + 5 * MINUTE;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    const next = withTiles(initial(), { id: 'b', groupId: 'g1' }, { id: 'z', groupId: 'g1' });
    expect((await w.dispatch({ type: 'replaceState', state: next })).notices).toEqual([]);
    expect(w.storage.local.data['state.beforeImport']).toEqual(before);
    expect(w.state().tabs.b).toMatchObject({ status: 'open', groupId: 'g1' });
    expect(w.state().tabs.z!.status).toBe('ghost');
    expect(w.tiles()).toHaveLength(3);
    expect(w.count('discardTab')).toBe(0);
    checkInvariants(w.state());
  });

  it('refuses a state that does not hold together', async () => {
    const w = await started((api) => { api.add(1); });
    const before = structuredClone(w.state());
    const { notices } = await w.dispatch({ type: 'replaceState', state: { ...initial(), activeWorkspaceId: 'nope' } });
    expect(notices).toHaveLength(1);
    expect(w.state()).toEqual(before);
  });

  it('replaces nothing when the previous state cannot be kept', async () => {
    const w = await started((api) => { api.add(1); });
    const before = structuredClone(w.state());
    w.storage.local.refuse = (items) => 'state.beforeImport' in items;
    const { notices } = await w.dispatch({ type: 'replaceState', state: initial() });
    expect(notices).toHaveLength(1);
    expect(w.state()).toEqual(before);
  });

  it('leaves the kept state of an earlier import as it was when a later import cannot be stored', async () => {
    const w = await started((api) => { api.add(1); });
    expect(w.storage.local.data['state.beforeImport']).toBeUndefined();
    w.storage.local.refuse = (items) => 'state' in items;
    const first = await w.dispatch({ type: 'replaceState', state: initial() });
    expect(first.refused).toBe(true);
    expect(w.storage.local.data['state.beforeImport'] ?? null).toBeNull();

    w.storage.local.refuse = () => false;
    await w.dispatch({ type: 'replaceState', state: initial() });
    const kept = structuredClone(w.storage.local.data['state.beforeImport']);
    expect(kept).toBeTruthy();
    w.storage.local.refuse = (items) => 'state' in items;
    expect((await w.dispatch({ type: 'replaceState', state: withTiles(initial(), { id: 'z' }) })).refused).toBe(true);
    expect(w.storage.local.data['state.beforeImport']).toEqual(kept);
    w.storage.local.refuse = () => false;
  });

  it('undoes an import once: the state before it comes back, its tabs reconnected, and no tab is opened', async () => {
    const w = await started((api) => { api.add(1, { url: 'https://a.test/', active: true }); api.add(1, { url: 'https://b.test/' }); });
    await w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: 'Mine' });
    const before = structuredClone(w.state());
    await w.dispatch({ type: 'replaceState', state: withTiles(initial(), { id: 'z', groupId: 'g1' }) });
    expect(Object.values(w.state().groups).map((g) => g.title)).not.toContain('Mine');
    const created = w.count('createTab');

    expect(await w.engine.undoImport()).toEqual({ notices: [] });
    expect(Object.values(w.state().groups).map((g) => g.title).sort()).toEqual(['Mine', 'Ungrouped']);
    expect(w.state().workspaces).toEqual(before.workspaces);
    const live = (s: AppState) => Object.values(s.tabs).filter((t) => t.status === 'open').map((t) => [t.id, t.chromeTabId]);
    expect(live(w.state())).toEqual(live(before));
    expect(w.state().tabs.z).toBeUndefined();
    expect(w.count('createTab')).toBe(created);
    expect(w.storage.local.data['state.beforeImport']).toBeNull();
    checkInvariants(w.state());

    const again = await w.engine.undoImport();
    expect(again).toEqual({ notices: ['There is no import to undo'], refused: true });
    expect(w.state().workspaces).toEqual(before.workspaces);
  });
});

describe('a worker that is killed', () => {
  type World = Awaited<ReturnType<typeof started>>;
  interface Scenario { prepare: () => Promise<World>; act: (engine: Engine, w: World) => Promise<unknown>; check: (w: World) => void }
  const group = (api: FakeApi, title: string, ...urls: string[]) => {
    const g = api.chrome.group(urls.map((url) => api.add(1, { url })));
    Object.assign(api.chrome.groupInfo(g), { title, color: 'red' });
  };
  /** Runs `act` in a worker killed at its 1st, 2nd, ... storage write, then lets a new worker take over. */
  async function killEverywhere({ prepare, act, check }: Scenario) {
    let points = 0;
    for (const when of ['after the write', 'before the next write'] as const) {
      for (let writes = when === 'after the write' ? 1 : 0; ; writes++) {
        vi.restoreAllMocks();
        const w = await prepare();
        const body = mortal(w.api, w.storage, writes, when);
        w.api.engine = undefined; // Chrome's events reach nobody until the next worker is there
        const done = act(new Engine(body.api, body.storage), w).then(() => 'done');
        let poll: ReturnType<typeof setInterval>;
        const killed = new Promise<string>((resolve) => { poll = setInterval(() => { if (body.isDead()) resolve('killed'); }, 5); });
        const how = await Promise.race([done, killed]);
        clearInterval(poll!);
        if (how === 'done') break;
        points++;
        const next = new Engine(w.api, w.storage);
        w.api.engine = next;
        await next.reconcile();
        await next.reconcile();
        try {
          checkInvariants(w.state());
          check(w);
        } catch (e) {
          throw new Error(`killed ${when} ${writes}: ${(e as Error).message}`, { cause: e });
        }
      }
    }
    expect(points).toBeGreaterThan(2);
  }
  const eachTabOnce = (w: World) => {
    const live = w.tiles().filter((t) => t.status !== 'ghost').map((t) => t.chromeTabId!).sort();
    expect(live).toEqual(w.api.chrome.tabs.filter((t) => w.api.pending.get(t.chromeTabId) !== APP).map((t) => t.chromeTabId).sort());
  };
  const named = (w: World, title: string) => Object.values(w.state().groups).filter((g) => g.title === title);
  const chromeGroups = (w: World) => w.api.chrome.groups.map((g) => [g.title, w.api.chrome.members(g.chromeGroupId).length]);
  const afterStartup = () => {
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 2 * MINUTE);
  };

  it('in replaceState duplicates no tab and keeps the Chrome groups', async () => {
    await killEverywhere({
      prepare: async () => {
        const w = await started((api) => { group(api, 'Work', 'https://a.test/', 'https://b.test/'); api.add(1, { url: 'https://c.test/', active: true }); });
        afterStartup();
        return w;
      },
      act: (engine) => engine.dispatch({
        type: 'replaceState', state: withTiles(initial(), { id: 'a', groupId: 'Work' }, { id: 'b', groupId: 'Work' }, { id: 'c' }, { id: 'z' }),
      }),
      check: (w) => {
        eachTabOnce(w);
        expect(w.tiles()).toHaveLength(w.state().tabs.z ? 4 : 3);
        expect(named(w, 'Work').map((g) => g.tabIds.length)).toEqual([2]);
        expect(chromeGroups(w)).toEqual([['Work', 2]]);
      },
    });
  }, 60_000);

  it('in selectWorkspace still collapses the groups of the other workspaces', async () => {
    await killEverywhere({
      prepare: async () => {
        const w = await started((api) => { group(api, 'Work', 'https://a.test/'); api.add(1, { active: true }); });
        await w.dispatch({ type: 'createWorkspace', name: 'Other' });
        await w.dispatch({ type: 'selectWorkspace', id: 'w1' });
        return w;
      },
      act: (engine, w) => engine.dispatch({ type: 'selectWorkspace', id: w.state().workspaceOrder.at(-1)! }),
      check: (w) => {
        expect(w.api.chrome.groups.map((g) => g.collapsed)).toEqual([w.state().activeWorkspaceId !== 'w1']);
      },
    });
  }, 60_000);

  it('while sync is turned on still lets the app win', async () => {
    await killEverywhere({
      prepare: async () => {
        const w = await started((api) => { group(api, 'Work', 'https://a.test/', 'https://b.test/'); api.add(1, { active: true }); });
        await w.dispatch({ type: 'updateSettings', patch: { syncChromeGroups: false } });
        w.api.chrome.ungroup([w.api.chrome.tabs.find((t) => t.url === 'https://a.test/')!.chromeTabId]);
        await w.engine.reconcile();
        return w;
      },
      act: (engine) => engine.dispatch({ type: 'updateSettings', patch: { syncChromeGroups: true } }),
      check: (w) => {
        expect(named(w, 'Work').map((g) => g.tabIds.length)).toEqual([2]);
        if (w.state().settings.syncChromeGroups) expect(chromeGroups(w)).toEqual([['Work', 2]]);
      },
    });
  }, 60_000);

  it('in a fresh start after corrupt data adopts the Chrome groups again', async () => {
    await killEverywhere({
      prepare: async () => {
        const w = await started((api) => { group(api, 'Work', 'https://a.test/', 'https://b.test/'); api.add(1, { active: true }); });
        w.storage.local.data.state = 'garbage';
        return w;
      },
      act: (engine) => engine.reconcile(),
      check: (w) => {
        eachTabOnce(w);
        expect(named(w, 'Work').map((g) => g.tabIds.length)).toEqual([2]);
        expect(chromeGroups(w)).toEqual([['Work', 2]]);
      },
    });
  }, 60_000);

  it('a query that fails once during replaceState duplicates no tab', async () => {
    const w = await started((api) => { api.add(1, { url: 'https://a.test/', active: true }); api.add(1, { url: 'https://b.test/' }); });
    afterStartup();
    w.api.before.tabs = () => { w.api.before = {}; throw new Error('once'); };
    const { notices } = await w.dispatch({ type: 'replaceState', state: withTiles(initial(), { id: 'a' }, { id: 'b' }, { id: 'z' }) });
    expect(notices).toHaveLength(1);
    await w.engine.reconcile();
    expect(w.tiles().map((t) => `${t.id} ${t.status}`).sort()).toEqual(['a open', 'b open', 'z ghost']);
    expect(w.count('discardTab')).toBe(0);
    w.api.add(1, { url: 'https://z.test/' }); // the matching by address ended with that reconcile
    await w.engine.reconcile();
    expect(w.state().tabs.z!.status).toBe('ghost');
    expect(w.tiles()).toHaveLength(4);
  });
});

describe('autopilot', () => {
  const old = (minutes: number) => Date.now() - minutes * MINUTE;
  const live = (id: string, chromeTabId: number, lastActiveAt: number): Parameters<typeof withTiles>[1] => ({ id, chromeTabId, lastActiveAt, url: `https://${id}.test/` });

  async function idle(days: number) {
    const s = withTiles(initial(), live('a', 1, old(40)), live('b', 2, old(days * 24 * 60)), live('c', 3, old(1)));
    const w = await started((api) => {
      for (const [i, id] of ['a', 'b', 'c'].entries()) api.add(1, { chromeTabId: i + 1, url: `https://${id}.test/` });
      api.add(1, { active: true });
    }, s);
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 2 * MINUTE); // past the startup minute
    return w;
  }

  it('sleeps idle tabs and moves forgotten ones to Inactive', async () => {
    const w = await idle(8);
    await w.engine.tick();
    expect(['a', 'b', 'c'].map((id) => w.state().tabs[id]!.status)).toEqual(['asleep', 'inactive', 'open']);
    expect(w.api.chrome.tabs.map((t) => t.url).sort()).not.toContain('https://b.test/');
    expect(w.notices()).toEqual([]);
    checkInvariants(w.state());
  });

  it('moves nothing to Inactive while Chrome may still be restoring tabs', async () => {
    const w = await idle(8);
    vi.mocked(Date.now).mockRestore();
    await w.engine.tick();
    expect(w.state().tabs.b!.status).toBe('open');
    expect(w.state().tabs.a!.status).toBe('asleep');
  });

  it('never shows notices for active tabs, and sees an activation it was not told about', async () => {
    const w = await idle(1);
    w.api.after.tabs = () => { w.api.chrome.activate(1); }; // after the snapshot it plans with
    await w.engine.tick();
    expect(w.state().tabs.a!.status).toBe('open');
    expect(w.notices()).toEqual([]);
  });

  it('a tab restored after a 7-day absence does not go Inactive at the first tick', async () => {
    const DAY = 24 * 60 * MINUTE;
    const storage = new FakeStorage();
    storage.local.data[LAST_SEEN] = Date.now() - 7 * DAY; // the browser's last minute
    const s = withTiles(initial(), { id: 'a', lastActiveAt: Date.now() - 9 * DAY }); // used 2 days before that
    const w = world((api) => { api.add(1, { url: 'https://a.test/' }); api.add(1, { active: true }); }, s, storage);
    w.engine.browserStarted();
    await w.engine.reconcile();
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 2 * MINUTE); // past the startup minute
    await w.engine.tick();
    expect(w.state().tabs.a!.status).toBe('asleep');
    expect(Date.now() - w.state().tabs.a!.lastActiveAt).toBeLessThan(2 * DAY + 5 * MINUTE);
  });

  it('idle time stops while no tick comes for more than 5 minutes, and counts on minute by minute', async () => {
    const s = withTiles(initial(), live('a', 1, old(20)));
    const w = await started((api) => { api.add(1, { chromeTabId: 1, url: 'https://a.test/' }); api.add(1, { active: true }); }, s);
    const real = Date.now;
    let offset = 2 * MINUTE;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + offset);
    await w.engine.tick();
    offset += 20 * MINUTE; // the computer slept
    await w.engine.tick();
    expect(w.state().tabs.a!.status).toBe('open'); // 22 minutes of use, not 42
    offset += 4 * MINUTE;
    await w.engine.tick();
    expect(w.state().tabs.a!.status).toBe('open'); // 26
    offset += 9 * MINUTE; // away again
    await w.engine.tick();
    expect(w.state().tabs.a!.status).toBe('open'); // still 26
    offset += 4 * MINUTE;
    await w.engine.tick();
    expect(w.state().tabs.a!.status).toBe('asleep'); // 30
  });

  it('shows the same failure only once, and keeps the last five notices', async () => {
    const w = await idle(1);
    w.api.before.discardTab = () => { throw new Error('no'); };
    await w.engine.tick();
    const shown = w.notices();
    expect(shown.length).toBeGreaterThan(0);
    await w.engine.tick();
    expect(w.notices()).toEqual(shown);
    for (let i = 0; i < 7; i++) w.api.add(1, { chromeTabId: 50 + i, title: `Idle ${i}` });
    await w.engine.reconcile();
    const real = vi.mocked(Date.now).getMockImplementation()!;
    for (let minutes = 4; minutes <= 36; minutes += 4) { // ticking all the while: idle time counts only then
      vi.mocked(Date.now).mockImplementation(() => real() + minutes * MINUTE);
      await w.engine.tick();
    }
    expect(w.notices()).toHaveLength(5);
  });
});

describe('unsaved text', () => {
  it('flags the tile of the tab, and only that', async () => {
    const w = await started((api) => { api.add(1); api.add(1); });
    const [a, b] = w.tiles();
    await w.engine.setDirty(a!.chromeTabId!, true);
    expect([a, b].map((t) => w.state().tabs[t!.id]!.dirty)).toEqual([true, false]);
    await w.engine.setDirty(a!.chromeTabId!, false);
    expect(w.state().tabs[a!.id]!.dirty).toBe(false);
    await w.engine.setDirty(12345, true);
    expect(w.tiles().some((t) => t.dirty)).toBe(false);
  });

  it('keeps the flag when the address change it comes with has not been taken in yet', async () => {
    const w = await started((api) => { api.add(1); });
    const tile = w.tiles()[0]!;
    Object.assign(w.api.chrome.tab(tile.chromeTabId!), { url: 'https://moved.test/' }); // not reconciled yet
    await w.engine.setDirty(tile.chromeTabId!, true);
    await w.engine.reconcile();
    expect(w.state().tabs[tile.id]).toMatchObject({ url: 'https://moved.test/', dirty: true });
  });

  it('flags a tab even when Chrome cannot be asked', async () => {
    const w = await started((api) => { api.add(1); });
    w.api.before.tabs = () => { throw new Error('no'); };
    await w.engine.setDirty(w.tiles()[0]!.chromeTabId!, true);
    expect(w.tiles()[0]!.dirty).toBe(true);
  });

  it('flags a tab that has no tile yet', async () => {
    const w = await started();
    const id = w.api.add(1);
    await w.engine.setDirty(id, true);
    expect(w.tile(id)).toMatchObject({ dirty: true });
  });
});

describe('app tab', () => {
  const appTabs = (api: FakeApi, windowId: number) => api.chrome.strip(windowId)
    .filter((t) => t.url === APP || api.pending.get(t.chromeTabId) === APP);

  it('every normal window gets one pinned app tab at index 0, at startup and when it is created', async () => {
    const w = await started((api) => { api.add(1, { active: true }); api.add(2, { active: true }); }, initial({ pinAppTab: true }));
    w.api.add(3, { active: true });
    await w.engine.reconcile();
    await w.engine.reconcile();
    for (const windowId of [1, 2, 3]) {
      expect(appTabs(w.api, windowId)).toMatchObject([{ pinned: true, index: 0, active: false }]);
    }
    expect(w.tiles()).toHaveLength(3);
  });

  it('a window Chrome brings back in the same browser session takes its tiles again, in their groups', async () => {
    const urls = { Work: ['https://a.test/', 'https://b.test/'], Read: ['https://c.test/'] };
    const open = (api: FakeApi, windowId: number) => {
      for (const [title, list] of Object.entries(urls)) {
        const g = api.chrome.group(list.map((url) => api.add(windowId, { url })));
        Object.assign(api.chrome.groupInfo(g), { title, color: 'green' });
      }
      api.add(windowId, { url: 'https://e.test/', active: true });
    };
    const w = await started((api) => { open(api, 1); api.add(2, { url: 'https://keep.test/', active: true }); });
    const shape = () => Object.values(w.state().groups).map((g) => `${g.title}: ${g.tabIds.map((id) => w.state().tabs[id]!.url).join(' ')}`).sort();
    const before = shape();
    for (const t of w.api.chrome.strip(1)) w.api.userClose(t.chromeTabId, true); // Chrome closed, kept running in the background
    await w.engine.reconcile();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * MINUTE);
    open(w.api, 3); // reopened: Chrome restores the window
    await w.engine.reconcile();
    await w.engine.reconcile();
    expect(shape()).toEqual(before);
    expect(w.tiles().filter((t) => t.status === 'ghost')).toEqual([]);
    checkInvariants(w.state());
  });

  it('closes the extra app tab when Chrome restores the old pinned one after a new one was made', async () => {
    const w = await started((api) => { api.add(1, { active: true }); }, initial({ pinAppTab: true }));
    w.api.settle();
    w.api.chrome.setPinned(w.api.add(1, { url: APP }), true); // the tab of the last session turns up late
    await w.engine.reconcile();
    await w.engine.reconcile();
    expect(appTabs(w.api, 1)).toMatchObject([{ pinned: true }]);
    expect(w.count('createTab')).toBe(1);
    expect(w.tiles()).toHaveLength(1);
  });

  it('keeps the app tab the user is on, and app pages that are not pinned', async () => {
    const w = await started((api) => {
      api.add(1, { url: APP, pinned: true });
      api.add(1, { url: APP, pinned: true, active: true });
      api.add(1, { url: APP });
    }, initial({ pinAppTab: true }));
    expect(appTabs(w.api, 1).map((t) => [t.pinned, t.active])).toEqual([[true, true], [false, false]]);
  });

  it('closes no app tab when pinning is off', async () => {
    const w = await started((api) => { api.add(1, { url: APP, pinned: true }); api.add(1, { url: APP, pinned: true }); });
    expect(appTabs(w.api, 1)).toHaveLength(2);
  });

  it('tabs that come back under new ids before the worker saw them leave take their tiles again', async () => {
    const w = await started((api) => { api.add(1, { url: 'https://a.test/' }); api.add(1, { url: 'https://b.test/', active: true }); });
    const before = w.tiles().map((t) => t.id).sort();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * MINUTE);
    for (const t of w.api.chrome.strip(1)) w.api.chrome.close(t.chromeTabId); // no events: they were missed
    w.api.add(2, { url: 'https://a.test/' });
    w.api.add(2, { url: 'https://b.test/', active: true });
    await w.engine.reconcile();
    expect(w.tiles().map((t) => t.id).sort()).toEqual(before);
    expect(w.tiles().filter((t) => t.status === 'ghost')).toEqual([]);
    checkInvariants(w.state());
  });

  it('recreates nothing after the pinned app tab is closed by the user', async () => {
    const w = await started((api) => { api.add(1, { active: true }); }, initial({ pinAppTab: true }));
    w.api.settle();
    w.api.userClose(appTabs(w.api, 1)[0]!.chromeTabId);
    await w.engine.reconcile();
    await w.dispatch({ type: 'createWorkspace', name: 'X' });
    const restarted = new Engine(w.api, w.storage);
    w.api.engine = restarted;
    await restarted.reconcile();
    expect(appTabs(w.api, 1)).toEqual([]);
    expect(w.count('createTab')).toBe(1);
  });

  it('keeps an app tab that Chrome restored, pinning it if needed', async () => {
    const w = await started((api) => {
      api.add(1, { url: APP, pinned: true });
      api.add(2, { active: true });
      api.pending.set(api.add(2, { url: '' }), APP);
    }, initial({ pinAppTab: true }));
    expect(appTabs(w.api, 1)).toHaveLength(1);
    expect(appTabs(w.api, 2)).toMatchObject([{ pinned: true, index: 0 }]);
    expect(w.count('createTab')).toBe(0);
  });

  it('pins nothing when the setting is off, and starts when it is turned on', async () => {
    const w = await started((api) => { api.add(1, { active: true }); });
    expect(appTabs(w.api, 1)).toEqual([]);
    await w.dispatch({ type: 'updateSettings', patch: { pinAppTab: true } });
    expect(appTabs(w.api, 1)).toHaveLength(1);
  });

  it('tries again when Chrome refuses', async () => {
    const w = world((api) => { api.add(1, { active: true }); }, initial({ pinAppTab: true }));
    let refusals = 0;
    w.api.before.createTab = () => { if (refusals++ === 0) throw new Error('Tabs cannot be edited right now'); };
    await w.engine.reconcile();
    await vi.waitFor(() => expect(appTabs(w.api, 1)).toHaveLength(1), 3000);
    expect(w.notices()).toEqual([]);
  });

  it('open-app focuses the app tab of the window, else creates one', async () => {
    const w = await started((api) => { api.add(1, { url: APP }); api.add(1, { active: true }); api.add(2, { active: true }); });
    await w.engine.openApp(1);
    expect(w.count('createTab')).toBe(0);
    expect(appTabs(w.api, 1)).toMatchObject([{ active: true }]);
    await w.engine.openApp(2);
    await w.engine.openApp(2);
    expect(appTabs(w.api, 2)).toMatchObject([{ active: true, pinned: false }]);
    expect(w.count('createTab')).toBe(1);
    expect(w.api.focused).toEqual([1, 2, 2]);
    await w.engine.openApp(55); // not a normal window
    expect(appTabs(w.api, 55)).toEqual([]);
    expect(w.api.focused.at(-1)).toBe(1);
  });
});

describe('random use', () => {
  /** Every Chrome tab has exactly one tile and the tiles that had a tab but were not closed are all still there. */
  it('never loses or duplicates a tab over 25 random sessions', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      let x = seed * 2654435761 % 4294967296;
      const r = () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
      const pick = <T>(list: T[]): T | undefined => list[Math.floor(r() * list.length)];
      const w = await started((api) => {
        for (let i = 0; i < 6; i++) api.add(1 + (i % 2), { active: i < 2 });
        for (const windowId of [1, 2]) api.add(windowId, { url: APP });
      });
      const closedByUser = new Set<number>(); // with the earlier ids of the tab
      const formerId = new Map<number, number>();
      const running: Promise<unknown>[] = [];
      for (let step = 0; step < 30; step++) {
        const chromeTab = pick(w.api.chrome.tabs.filter((t) => t.url !== APP && w.api.pending.get(t.chromeTabId) !== APP));
        const tiles = w.tiles();
        const tile = pick(tiles);
        const group = pick(Object.values(w.state().groups));
        switch (Math.floor(r() * 14)) {
          case 0: w.api.add(1 + Math.floor(r() * 2)); break;
          case 1: if (chromeTab) {
            for (let id: number | undefined = chromeTab.chromeTabId; id !== undefined; id = formerId.get(id)) closedByUser.add(id);
            w.api.userClose(chromeTab.chromeTabId);
          } break;
          case 2: if (chromeTab) w.api.navigate(chromeTab.chromeTabId, `https://n${step}.test/`); break;
          case 3: if (chromeTab) { const was = chromeTab.chromeTabId; formerId.set(w.api.replace(was), was); } break;
          case 4: if (chromeTab && !chromeTab.pinned) w.api.chrome.group([chromeTab.chromeTabId]); break;
          case 5: if (chromeTab) w.api.chrome.moveToWindow(chromeTab.chromeTabId, 1 + Math.floor(r() * 2)); break;
          case 6: if (chromeTab) w.api.chrome.activate(chromeTab.chromeTabId); break;
          case 7: w.api.settle(); break;
          case 8: if (tile) running.push(w.dispatch({ type: 'openTab', tabId: tile.id })); break;
          case 9: if (tile) running.push(w.dispatch({ type: 'sleepTabs', tabIds: [tile.id] })); break;
          case 10: if (tile) running.push(w.dispatch({ type: 'stashTabs', tabIds: [tile.id] })); break;
          case 11: if (tile && group) running.push(w.dispatch({ type: 'moveTabs', tabIds: [tile.id], groupId: group.id, index: 0 })); break;
          case 12: running.push(w.dispatch({ type: 'createGroup', workspaceId: 'w1', title: `G${step}`, tabIds: tile ? [tile.id] : [] })); break;
          case 13: running.push(w.dispatch({ type: 'openUrl', url: `https://o${step}.test/` })); break;
        }
        if (r() < 0.4) running.push(w.engine.reconcile());
        if (r() < 0.3) await Promise.all(running.splice(0));
      }
      await Promise.all(running);
      w.api.settle();
      for (let i = 0; i < 3; i++) await w.engine.reconcile();
      const where = `seed ${seed}`;
      checkInvariants(w.state());
      const open = w.api.chrome.tabs.filter((t) => t.url !== APP).map((t) => t.chromeTabId).sort();
      const held = w.tiles().filter((t) => t.status === 'open' || t.status === 'asleep').map((t) => t.chromeTabId!).sort();
      expect(held, where).toEqual(open);
      const history = new Map<string, Set<number>>(); // every Chrome tab a tile has ever had
      for (const { state } of w.storage.local.writes as { state?: AppState }[]) {
        for (const t of Object.values(state?.tabs ?? {})) history.set(t.id, (history.get(t.id) ?? new Set()).add(t.chromeTabId ?? -1));
      }
      for (const [id, chromeIds] of history) {
        if (![...chromeIds].some((x) => closedByUser.has(x))) expect(w.state().tabs[id], `${where}, tile ${id}`).toBeDefined();
      }
      for (const t of w.api.chrome.tabs) {
        const tile = w.tile(t.chromeTabId);
        if (!tile || t.pinned) continue;
        const g = w.state().groups[tile.groupId]!;
        const inChrome = w.api.chrome.groups.find((x) => x.chromeGroupId === t.chromeGroupId);
        expect(inChrome?.title ?? 'Ungrouped', where).toBe(g.title);
      }
    }
  }, 120_000);
});
