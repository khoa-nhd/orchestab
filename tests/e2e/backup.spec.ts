import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { AppState } from '../../src/core/types';
import { dispatch, expect, test, tile, type Browser } from './fixtures';

// 1x1 pixel.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const group = (app: Page, title: string) => app.locator('[data-panel]', { has: app.getByRole('heading', { name: title, exact: true }) });
const settings = (app: Page) => app.getByRole('dialog', { name: 'Settings' });
const urls = (b: Browser) => b.worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.pendingUrl || t.url));
/** The bytes of the stored wallpaper picture; null when there is none. */
const picture = (app: Page) => app.evaluate(() => new Promise<number[] | null>((resolve) => {
  const open = indexedDB.open('orchestab', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('wallpaper');
  open.onsuccess = () => {
    const get = open.result.transaction('wallpaper').objectStore('wallpaper').get('image');
    get.onsuccess = async () => {
      open.result.close();
      resolve(get.result instanceof Blob ? [...new Uint8Array(await get.result.arrayBuffer())] : null);
    };
  };
}));

/** A PNG made by the page: 2x2, of one color. */
const madePng = (app: Page) => app.evaluate(async () => {
  const canvas = new OffscreenCanvas(2, 2);
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#336699';
  g.fillRect(0, 0, 2, 2);
  return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())];
});

const stored = (b: Browser, key: string) => b.worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);

async function openSettings(app: Page) {
  await app.getByRole('button', { name: 'Settings' }).click();
  await expect(settings(app)).toBeVisible();
  return settings(app);
}

async function tabsIn(b: Browser, site: string, titles: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const title of titles) {
    await b.worker.evaluate((url) => chrome.tabs.create({ url, active: false }).then(() => {}), `${site}/${title}`);
    ids.push((await b.tileOf(title)).id);
  }
  return ids;
}

/** Group Work with these tabs, beside Ungrouped. */
async function work(b: Browser, site: string, titles: string[]): Promise<Page> {
  const tabIds = await tabsIn(b, site, titles);
  const app = await b.openApp();
  await dispatch(app, { type: 'createGroup', workspaceId: (await b.state())!.activeWorkspaceId, title: 'Work', tabIds, column: 1 });
  await expect(group(app, 'Work').locator('button[data-tab-id]')).toHaveText(titles);
  return app;
}

test('export, wipe, import: workspaces, groups, Frequent and wallpaper return; live tabs reconnect', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one', 'two']);
  const workspaceId = (await b.state())!.activeWorkspaceId;
  await dispatch(app, { type: 'createWorkspace', name: 'Second' });
  await dispatch(app, { type: 'selectWorkspace', id: workspaceId });
  await dispatch(app, { type: 'createWidget', workspaceId, board: 'frequent', kind: 'links' });
  const links = Object.values((await b.state())!.widgets)[0]!;
  await dispatch(app, { type: 'addLinks', widgetId: links.id, links: [{ url: `${site}/kept`, title: 'Kept link' }], index: 0 });

  const panel = await openSettings(app);
  await panel.getByLabel('Wallpaper picture').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
  await expect(app.locator('html')).toHaveAttribute('data-wallpaper', 'image');
  const before = (await b.state())!;

  const [file] = await Promise.all([app.waitForEvent('download'), panel.getByRole('button', { name: 'Export backup' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^orchestab-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await file.path();
  const backup = JSON.parse(await readFile(path, 'utf8')) as { app: string; state: AppState; wallpaper: string };
  expect(backup.app).toBe('orchestab');
  expect(backup.wallpaper).toBe(`data:image/png;base64,${PNG.toString('base64')}`);

  // Wiped: nothing stored, no picture.
  await b.worker.evaluate(() => chrome.storage.local.clear());
  await app.evaluate(() => new Promise((resolve) => {
    const request = indexedDB.deleteDatabase('orchestab');
    request.onsuccess = request.onerror = request.onblocked = resolve;
  }));
  await dispatch(app, { type: 'updateSettings', patch: { clock: '12h' } });
  await app.reload();
  await expect(app.getByRole('button', { name: 'Second' })).toHaveCount(0);
  await expect(app.locator('html')).not.toHaveAttribute('data-wallpaper', /./);
  const tabsBefore = (await urls(b)).length;

  // A picture of its own before the import, which Undo import has to bring back.
  const own = await madePng(app);
  const again = await openSettings(app);
  await again.getByLabel('Wallpaper picture').setInputFiles({ name: 'own.png', mimeType: 'image/png', buffer: Buffer.from(own) });
  await expect.poll(() => picture(app)).toEqual(own);

  await again.getByLabel('Backup file').setInputFiles(path);
  await expect(again.getByText(/^This backup has 2 workspaces, 1 group, 2 tabs, 0 in Inactive and 1 widget\./)).toBeVisible();
  await again.getByRole('button', { name: 'Replace' }).click();
  await expect(app.locator('html')).toHaveAttribute('data-wallpaper', 'image');
  await expect.poll(() => picture(app)).toEqual([...PNG]);
  await expect(app.getByRole('button', { name: 'Second' })).toBeVisible();
  await expect(group(app, 'Work').locator('button[data-tab-id]')).toHaveText(['one', 'two']);

  // The same tiles, each matched to its open tab again; no tab was opened.
  await expect.poll(async () => {
    const s = (await b.state())!;
    return before.groups[Object.keys(before.groups).find((id) => before.groups[id]!.title === 'Work')!]!.tabIds
      .map((id) => s.tabs[id]?.status);
  }).toEqual(['open', 'open']);
  const after = (await b.state())!;
  expect(after.workspaceOrder).toEqual(before.workspaceOrder);
  expect(Object.keys(after.groups).sort()).toEqual(Object.keys(before.groups).sort());
  expect(after.widgets[links.id]).toEqual(before.widgets[links.id]);
  expect((await urls(b)).length).toBe(tabsBefore);
  expect((await urls(b)).filter((u) => u === `${site}/one`)).toHaveLength(1);
  await app.keyboard.press('Escape');
  await expect(settings(app)).toHaveCount(0);
  await app.locator('[data-frequent-toggle]').click();
  await expect(app.getByText('Kept link')).toBeVisible();

  // Undone: the wiped state again.
  await app.locator('[data-frequent-toggle]').click();
  await openSettings(app);
  await settings(app).getByRole('button', { name: 'Undo import' }).click();
  await expect(app.getByRole('button', { name: 'Second' })).toHaveCount(0);
  await expect(settings(app).getByRole('button', { name: 'Undo import' })).toHaveCount(0);
  expect(await stored(b, 'state.beforeImport')).toBeNull();
  await expect.poll(() => picture(app)).toEqual(own);
  await expect(app.locator('html')).toHaveAttribute('data-wallpaper', 'image');
});

test('importing a hostile file shows why and leaves the state byte-identical', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one']);
  const panel = await openSettings(app);
  const before = JSON.stringify(await b.state());
  const valid = (await b.state())!;
  const files: [string, string][] = [
    ['{"app":"orchestab","state":', 'The backup file could not be read.'],
    [JSON.stringify({ app: 'orchestab', state: { ...valid, activeWorkspaceId: 'nowhere' } }), 'Backup has a dangling reference: activeWorkspaceId'],
    [JSON.stringify({ app: 'orchestab', state: { ...valid, version: 2 } }), 'This is not an Orchestab backup file.'],
  ];
  for (const [text, error] of files) {
    await panel.getByLabel('Backup file').setInputFiles({ name: 'evil.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await expect(panel.getByRole('alert')).toHaveText(error);
    await expect(panel.getByRole('button', { name: 'Replace' })).toHaveCount(0);
  }
  // Delays that would put every tab to sleep at once are brought into range, and the summary says so.
  const tiny = { ...valid, settings: { ...valid.settings, sleepAfterMinutes: 0.0001, inactiveAfterDays: 0.0001 } };
  await panel.getByLabel('Backup file').setInputFiles({
    name: 'tiny.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'orchestab', state: tiny })),
  });
  await expect(panel.getByText('Sleep after was 0.0001 minutes: 1 is used. Move to Inactive after was 0.0001 days: 1 is used.')).toBeVisible();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  expect(JSON.stringify(await b.state())).toBe(before);
  expect(await stored(b, 'state.beforeImport')).toBeUndefined();
});

test('theme, accent ring, columns and an exempt domain apply at once', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one']);
  const panel = await openSettings(app);
  const html = app.locator('html');

  await panel.getByRole('radio', { name: 'Dark' }).check();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => app.evaluate(() => getComputedStyle(document.body.parentElement!).backgroundColor)).toBe('rgb(11, 12, 15)');
  await panel.getByRole('radio', { name: 'Light' }).check();
  await expect.poll(() => app.evaluate(() => getComputedStyle(document.body.parentElement!).backgroundColor)).toBe('rgb(247, 247, 248)');

  // Yellow has 1.4:1 on the light page: rings and marks take a darker yellow, the accent stays.
  await panel.getByLabel('Custom accent').fill('#ffd60a');
  await expect.poll(() => app.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#ffd60a');
  const ring = await app.evaluate(() => document.documentElement.style.getPropertyValue('--accent-ring'));
  expect(ring).not.toBe('#ffd60a');
  await panel.getByRole('radio', { name: 'Light' }).focus();
  await app.keyboard.press('Shift+Tab');
  await app.keyboard.press('Tab');
  const outline = await app.evaluate(() => getComputedStyle(document.activeElement!.nextElementSibling ?? document.activeElement!).outlineColor);
  const [r, g, bl] = [1, 3, 5].map((i) => Number.parseInt(ring.slice(i, i + 2), 16));
  expect(outline).toBe(`rgb(${r}, ${g}, ${bl})`);
  expect(await app.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--on-accent').trim())).toBe('#000000');

  await panel.getByRole('radio', { name: '3 columns' }).check();
  await expect(app.locator('[data-board="tabs"] [data-column]')).toHaveCount(3);
  await app.setViewportSize({ width: 1600, height: 720 }); // room for six
  await panel.getByRole('radio', { name: '6 columns' }).check();
  await expect(app.locator('[data-board="tabs"] [data-column]')).toHaveCount(6);

  await expect(tile(app, 'one').getByRole('img', { name: 'Never sleeps' })).toHaveCount(0);
  await panel.getByRole('textbox', { name: 'Never sleep on' }).fill(`${site}/one`);
  await panel.getByRole('textbox', { name: 'Never sleep on' }).press('Enter');
  await expect(panel.getByRole('listitem')).toHaveText('127.0.0.1');
  await expect(tile(app, 'one').getByRole('img', { name: 'Never sleeps' })).toHaveCount(1);
  expect((await b.state())!.settings.neverSleepDomains).toEqual(['127.0.0.1']);
});

test('turning group sync off and on again keeps the groups', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one', 'two']);
  const chromeGroups = () => b.worker.evaluate(async () => {
    const groups = await chrome.tabGroups.query({});
    return Promise.all(groups.map(async (g) => [g.title, (await chrome.tabs.query({ groupId: g.id })).length]));
  });
  await expect.poll(chromeGroups).toEqual([['Work', 2]]);
  const panel = await openSettings(app);
  const sync = panel.getByRole('switch', { name: 'Sync Chrome tab groups' });
  await sync.uncheck();
  await expect.poll(async () => (await b.state())!.settings.syncChromeGroups).toBe(false);
  await sync.check();
  await expect.poll(async () => (await b.state())!.settings.syncChromeGroups).toBe(true);
  await expect.poll(chromeGroups).toEqual([['Work', 2]]);
  await app.keyboard.press('Escape');
  await expect(group(app, 'Work').locator('button[data-tab-id]')).toHaveText(['one', 'two']);
  expect(Object.values((await b.state())!.groups).filter((g) => g.kind === 'normal').map((g) => g.title)).toEqual(['Work']);
});
