import type { Page } from '@playwright/test';
import type { SnapGroup, SnapTab } from '../../src/core/ingest';
import { FakeChrome } from '../unit/fakeChrome';
import { dispatch, expect, test, tile, type Browser } from './fixtures';

async function open(browser: Browser, site: string, ...titles: string[]): Promise<Page[]> {
  const pages: Page[] = [];
  for (const title of titles) {
    const page = await browser.context.newPage();
    await page.goto(`${site}/${title}`);
    pages.push(page);
  }
  for (const title of titles) await browser.tileOf(title);
  return pages;
}

test('open pages appear, renaming a title updates the tile', async ({ browser_: b, site }) => {
  const [first] = await open(b, site, 'first', 'second');
  const app = await b.openApp();
  await expect(tile(app, 'first')).toHaveCount(1);
  await expect(tile(app, 'second')).toHaveCount(1);
  await expect(app.locator('button[data-tab-id]')).toHaveCount(2); // neither the app's own tabs nor blank ones
  await first!.evaluate(() => { document.title = 'renamed'; });
  await expect(tile(app, 'renamed')).toHaveCount(1);
  await expect(tile(app, 'first')).toHaveCount(0);
});

test('clicking a tile activates that tab and focuses its window', async ({ browser_: b, site }) => {
  await open(b, site, 'here');
  await b.worker.evaluate((url) => chrome.windows.create({ url }).then(() => {}), `${site}/elsewhere`);
  const target = await b.tileOf('elsewhere');
  await b.worker.evaluate((windowId) => chrome.tabs.create({ windowId, active: true, url: 'about:blank#other' }).then(() => {}), target.windowId!);
  const app = await b.openApp();
  await b.worker.evaluate((windowId) => chrome.windows.update(windowId, { focused: true }).then(() => {}), (await b.tileOf('here')).windowId!);
  await tile(app, 'elsewhere').click();
  await expect.poll(() => b.worker.evaluate(async (id) => (await chrome.tabs.get(id)).active, target.chromeTabId!)).toBe(true);
  await expect.poll(() => b.worker.evaluate(async () => (await chrome.windows.getLastFocused()).id)).toBe(target.windowId);
});

test('grouping in Chrome shows on the page and back', async ({ browser_: b, site }) => {
  await open(b, site, 'one', 'two', 'three');
  const app = await b.openApp();
  const ids = [(await b.tileOf('one')).chromeTabId!, (await b.tileOf('two')).chromeTabId!];
  const chromeGroupId = await b.worker.evaluate(async (tabIds) => {
    const id = await chrome.tabs.group({ tabIds: tabIds as [number, number] });
    await chrome.tabGroups.update(id, { title: 'From Chrome', color: 'pink' });
    return id;
  }, ids);
  const section = app.locator('section', { has: app.getByRole('heading', { name: 'From Chrome' }) });
  await expect(section.locator('button[data-tab-id]')).toHaveText(['one', 'two']);
  await expect(section).toHaveAttribute('data-color', 'pink');

  const one = await b.tileOf('one');
  const two = await b.tileOf('two');
  const three = await b.tileOf('three');
  await dispatch(app, { type: 'updateGroup', id: one.groupId, patch: { title: 'From app', color: 'cyan' } });
  await dispatch(app, { type: 'moveTabs', tabIds: [three.id], groupId: one.groupId, index: 0 });
  await dispatch(app, { type: 'createGroup', workspaceId: (await b.state())!.activeWorkspaceId, title: 'Made here', color: 'red', tabIds: [two.id] });
  const groups = () => b.worker.evaluate(async () => Object.fromEntries(await Promise.all((await chrome.tabGroups.query({})).map(
    async (g) => [g.title, [g.color, ...(await chrome.tabs.query({ groupId: g.id })).map((t) => t.title)]]))));
  await expect.poll(groups).toEqual({ 'From app': ['cyan', 'three', 'one'], 'Made here': ['red', 'two'] });
  expect(await b.worker.evaluate(async (id) => (await chrome.tabGroups.get(id)).title, chromeGroupId)).toBe('From app');
  await expect(app.locator('section h2')).toHaveText(['Ungrouped', 'From app', 'Made here']);
  await expect(app.locator('button[data-tab-id]')).toHaveCount(3);
});

test('sleepTabs makes chrome.tabs.get(id).discarded true and the tile asleep', async ({ browser_: b, site }) => {
  await open(b, site, 'sleepy', 'awake');
  const app = await b.openApp();
  const { id } = await b.tileOf('sleepy');
  expect(await dispatch(app, { type: 'sleepTabs', tabIds: [id] })).toEqual({ notices: [] });
  await expect(tile(app, 'sleepy')).toHaveAttribute('data-status', 'asleep');
  const { chromeTabId } = (await b.state())!.tabs[id]!; // Chrome gives a discarded tab a new id
  expect(await b.worker.evaluate(async (t) => (await chrome.tabs.get(t)).discarded, chromeTabId!)).toBe(true);
  await expect(app.locator('button[data-tab-id]')).toHaveCount(2);
  await tile(app, 'sleepy').click();
  await expect(tile(app, 'sleepy')).toHaveAttribute('data-status', 'open');
  await expect(app.locator('button[data-tab-id]')).toHaveCount(2);
});

test('closing the browser context and relaunching the same profile keeps every tile as sleeping', async ({ launch, site }) => {
  const first = await launch();
  await open(first, site, 'kept-a', 'kept-b', 'kept-c');
  const before = Object.keys((await first.state())!.tabs).sort();
  await first.quit();
  const second = await launch();
  const app = await second.openApp();
  for (const title of ['kept-a', 'kept-b', 'kept-c']) {
    await expect(tile(app, title)).toHaveCount(1);
    await expect(tile(app, title)).toHaveAttribute('data-status', 'ghost');
  }
  expect(Object.keys((await second.state())!.tabs).sort()).toEqual(before);
});

test('tabs that Chrome restores get their old tiles back', async ({ launch, site }) => {
  const first = await launch();
  await open(first, site, 'back-a', 'back-b');
  const before = Object.keys((await first.state())!.tabs).sort();
  await first.quit();
  const second = await launch(['--restore-last-session']);
  const app = await second.openApp();
  for (const title of ['back-a', 'back-b']) await expect(tile(app, title)).toHaveAttribute('data-status', /open|asleep/);
  expect(Object.keys((await second.state())!.tabs).sort()).toEqual(before);
  const appTabs = () => second.worker.evaluate(async () => (await chrome.tabs.query({ pinned: true })).filter((t) => t.url?.endsWith('/app.html')).length);
  await expect.poll(appTabs).toBe(1);
});

test('Ctrl+T page: clicking a tile closes the temporary tab', async ({ browser_: b, site }) => {
  await open(b, site, 'target', 'other');
  const newTab = await b.newTab();
  await expect(tile(newTab, 'target')).toHaveCount(1);
  const closed = newTab.waitForEvent('close');
  await tile(newTab, 'target').click();
  await closed;
  const { chromeTabId } = await b.tileOf('target');
  expect(await b.worker.evaluate(async (id) => (await chrome.tabs.get(id)).active, chromeTabId!)).toBe(true);
  expect(await b.worker.evaluate(async () => (await chrome.tabs.query({ url: 'chrome://newtab/' })).length)).toBe(0);
});

test('Ctrl+T page: a sleeping tile without a tab opens in the temporary tab', async ({ browser_: b, site }) => {
  await open(b, site, 'later', 'other');
  const app = await b.openApp();
  const { id } = await b.tileOf('later');
  await dispatch(app, { type: 'stashTabs', tabIds: [id] });
  await dispatch(app, { type: 'restoreInactive', tabIds: [id], open: false });
  const newTab = await b.newTab();
  await expect(tile(newTab, 'later')).toHaveAttribute('data-status', 'ghost');
  await tile(newTab, 'later').click();
  await newTab.waitForURL(`${site}/later`);
  await expect(tile(app, 'later')).toHaveAttribute('data-status', 'open');
  await expect(app.locator('button[data-tab-id]')).toHaveCount(2);
  expect((await b.tileOf('later')).id).toBe(id);
});

test('Ctrl+T shows Chrome\'s own page when the override is off', async ({ browser_: b, site }) => {
  await open(b, site, 'page');
  const app = await b.openApp();
  await dispatch(app, { type: 'updateSettings', patch: { overrideNewTab: false } });
  const newTab = await b.newTab();
  await expect.poll(() => newTab.url()).toMatch(/^chrome:\/\/new-tab-page/);
  await expect(app.locator('button[data-tab-id]')).toHaveCount(1);
});

test('a New Tab opened in the background goes to Chrome\'s own page, and the selected tab stays put', async ({ browser_: b, site }) => {
  const [page] = await open(b, site, 'selected');
  const app = await b.openApp();
  await dispatch(app, { type: 'updateSettings', patch: { overrideNewTab: false } });
  await page!.bringToFront();
  const opened = b.context.waitForEvent('page');
  const windowId = (await b.tileOf('selected')).windowId!;
  await b.worker.evaluate((id) => chrome.tabs.create({ windowId: id, active: false }).then(() => {}), windowId);
  const background = await opened;
  await expect.poll(() => background.url()).toMatch(/^chrome:\/\/new-tab-page/);
  expect(page!.url()).toBe(`${site}/selected`);
  expect(app.url()).toBe(`${b.origin}/app.html`);
});

test('closing a tab removes its tile, closing many at once too', async ({ browser_: b, site }) => {
  const pages = await open(b, site, 'c1', 'c2', 'c3', 'c4', 'c5', 'c6');
  const app = await b.openApp();
  await Promise.all(pages.slice(1).map((p) => p.close()));
  await expect(app.locator('button[data-tab-id]')).toHaveText(['c1']);
  await expect.poll(async () => (await b.state())!.undo.flatMap((u) => u.tabs).length).toBe(5);
});

test('the pinned app tab is at index 0 and stays closed when the user closes it', async ({ browser_: b, site }) => {
  await open(b, site, 'page');
  const pinned = () => b.worker.evaluate(async () => (await chrome.tabs.query({ pinned: true })).map((t) => [t.index, new URL(t.url || t.pendingUrl!).pathname]));
  await expect.poll(pinned).toEqual([[0, '/app.html']]);
  await b.worker.evaluate(async () => chrome.tabs.remove((await chrome.tabs.query({ pinned: true }))[0]!.id!));
  await open(b, site, 'page-2'); // at least one reconcile later
  expect(await pinned()).toEqual([]);
});

test('closing the last tabs of a window leaves the app in it', async ({ browser_: b, site }) => {
  await open(b, site, 'a');
  const app = await b.openApp();
  await dispatch(app, { type: 'updateSettings', patch: { pinAppTab: false } });
  const windowId = await b.worker.evaluate(async (url) => (await chrome.windows.create({ url }))!.id!, `${site}/alone`);
  const { id } = await b.tileOf('alone');
  await dispatch(app, { type: 'stashTabs', tabIds: [id] });
  await expect.poll(() => b.worker.evaluate(async (w) => (await chrome.tabs.query({ windowId: w })).map((t) => new URL(t.url || t.pendingUrl!).pathname), windowId))
    .toEqual(['/app.html']);
  expect((await b.state())!.tabs[id]!.status).toBe('inactive');
});

test('typing marks the tile as unsaved, a password does not, and the page cannot dispatch', async ({ browser_: b, site }) => {
  const [page, other] = await open(b, site, 'form', 'login');
  await page!.locator('textarea').fill('a private draft');
  await other!.locator('input').fill('secret');
  await expect.poll(async () => (await b.tile('form'))!.dirty).toBe(true);
  expect((await b.tile('login'))!.dirty).toBe(false);
  const stored = await b.worker.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]));
  expect(stored).not.toContain('draft');
  expect(stored).not.toContain('secret');
  // The content script's world has chrome.runtime, the page itself does not.
  const { chromeTabId } = await b.tileOf('form');
  const answer = await b.worker.evaluate(async (tabId) => {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => chrome.runtime.sendMessage({ type: 'dispatch', command: { type: 'createWorkspace', name: 'Hacked' } }).then((r) => r ?? 'refused', () => 'refused'),
    });
    return result!.result;
  }, chromeTabId!);
  expect(answer).toBe('refused');
  const storage = await b.worker.evaluate(async (tabId) => {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => Promise.all([
        chrome.storage.local.get(null).then(() => 'read', (e) => String(e)),
        chrome.storage.local.set({ state: 'garbage' }).then(() => 'written', (e) => String(e)),
      ]),
    });
    return result!.result;
  }, chromeTabId!);
  expect(storage).toEqual([expect.stringContaining('not allowed'), expect.stringContaining('not allowed')]);
  expect(Object.values((await b.state())!.workspaces).map((w) => w.name)).toEqual(['Main']);
});

test('the pages and the worker report no errors', async ({ browser_: b, site }) => {
  const errors: string[] = [];
  b.context.on('weberror', (e) => errors.push(String(e.error())));
  b.context.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await open(b, site, 'page');
  const app = await b.openApp();
  await expect(tile(app, 'page')).toHaveCount(1);
  expect(await b.worker.evaluate(async () => (await chrome.storage.session.get('notices')).notices)).toBeUndefined();
  expect(errors).toEqual([]);
});

test('Chrome places grouped tabs where the fake of the unit tests does', async ({ browser_: b, site }) => {
  test.setTimeout(120_000);
  const app = await b.openApp();
  await dispatch(app, { type: 'updateSettings', patch: { syncChromeGroups: false, pinAppTab: false } }); // keep the engine out
  const windowId = await b.worker.evaluate(async (url) => {
    const w = (await chrome.windows.create({ url }))!;
    for (let i = 1; i < 9; i++) await chrome.tabs.create({ windowId: w.id!, url: `${url}${i}`, active: false });
    return w.id!;
  }, `${site}/t`);
  const real = () => b.worker.evaluate(async (w): Promise<{ tabs: SnapTab[]; groups: SnapGroup[] }> => ({
    tabs: (await chrome.tabs.query({ windowId: w })).map((t) => ({
      chromeTabId: t.id!, windowId: t.windowId, index: t.index, url: '', title: '', active: false, pinned: t.pinned, audible: false,
      discarded: false, chromeGroupId: t.groupId,
    })),
    groups: (await chrome.tabGroups.query({ windowId: w })).map((g) => ({ chromeGroupId: g.id, windowId: w, title: '', color: 'grey', collapsed: false })),
  }), windowId);
  let x = 20261130;
  const int = (n: number) => { x = (x * 1664525 + 1013904223) % 4294967296; return Math.floor(x / 4294967296 * n); };
  for (let step = 0; step < 150; step++) {
    const snap = await real();
    const fake = new FakeChrome(snap);
    const some = () => {
      const picked = snap.tabs.filter(() => int(3) === 0).map((t) => t.chromeTabId);
      return picked.length > 0 ? picked.sort(() => int(3) - 1) : [snap.tabs[int(snap.tabs.length)]!.chromeTabId];
    };
    const loose = some().filter((id) => !fake.tab(id).pinned);
    const group = snap.groups[int(snap.groups.length)];
    const kind = int(5);
    let what = '';
    if (kind === 0 && loose.length > 0) {
      what = `new group ${loose}`;
      const made = await b.worker.evaluate(([ids, w]) => chrome.tabs.group({ tabIds: ids as [number], createProperties: { windowId: w as number } }), [loose, windowId] as const);
      const id = fake.group(loose, undefined, windowId);
      for (const t of fake.tabs) if (t.chromeGroupId === id) t.chromeGroupId = made;
    } else if (kind === 1 && group && loose.length > 0) {
      what = `join ${group.chromeGroupId} ${loose}`;
      await b.worker.evaluate(([ids, g]) => chrome.tabs.group({ tabIds: ids as [number], groupId: g as number }).then(() => {}), [loose, group.chromeGroupId] as const);
      fake.group(loose, group.chromeGroupId, windowId);
    } else if (kind === 2) {
      const [id] = some(); // one op of the engine ungroups each tab in turn, as Chrome does
      what = `ungroup ${id}`;
      await b.worker.evaluate((t) => chrome.tabs.ungroup(t).then(() => {}), id!);
      fake.ungroup([id!]);
    } else if (kind === 3 && group) {
      const members = fake.members(group.chromeGroupId);
      const from = members[int(members.length)]!;
      const at = int(members.length);
      what = `move ${from} to place ${at} of its group`;
      const order = members.filter((m) => m !== from);
      order.splice(at, 0, from);
      const index = Math.min(...members.map((m) => fake.tab(m).index)) + at;
      await b.worker.evaluate(([t, i]) => chrome.tabs.move(t!, { index: i! }).then(() => {}), [from, index]);
      fake.order(group.chromeGroupId, order);
    } else if (kind === 4) {
      const ids = some();
      what = `ungroup together ${ids}`;
      await b.worker.evaluate((t) => chrome.tabs.ungroup(t as [number]).then(() => {}), ids);
      fake.ungroup(ids);
    }
    const strip = (tabs: SnapTab[]) => [...tabs].sort((p, q) => p.index - q.index).map((t) => `${t.chromeTabId}:${t.chromeGroupId}`);
    expect(strip((await real()).tabs), `step ${step}: ${what}, from ${strip(snap.tabs)}`).toEqual(strip(fake.tabs));
  }
});
