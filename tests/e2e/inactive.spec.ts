import type { Locator, Page } from '@playwright/test';
import { dispatch, expect, test, tile, type Browser } from './fixtures';

const bar = (app: Page) => app.getByTestId('inactive-zone');
const toggle = (app: Page) => app.getByRole('button', { name: /^Inactive/ });
const entry = (app: Page, title: string) => app.locator('button[data-inactive-id]').filter({ hasText: title });
const section = (app: Page, title: string) => app.locator('.drawer-section', { has: app.getByRole('heading', { name: title, exact: true }) });
const group = (app: Page, title: string) => app.locator('[data-panel]', { has: app.getByRole('heading', { name: title, exact: true }) });
const tilesIn = (app: Page, title: string) => group(app, title).locator('button[data-tab-id]');
const toast = (app: Page, text: string) => app.locator('[data-toast]').filter({ hasText: text });
const urls = (b: Browser) => b.worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.pendingUrl || t.url));

async function point(of: Locator, x = 0.5, y = 0.5): Promise<[number, number]> {
  const box = (await of.boundingBox())!;
  return [box.x + box.width * x, box.y + box.height * y];
}
async function drag(app: Page, from: Locator, to: Locator, x = 0.5, y = 0.5): Promise<void> {
  await app.mouse.move(...await point(from, 0.3));
  await app.mouse.down();
  await app.mouse.move(...await point(to, x, y), { steps: 8 });
  await expect(app.locator('.drop-mark')).toBeVisible();
  await app.mouse.up();
  await app.waitForTimeout(100); // dnd-kit swallows clicks for a moment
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
  await expect(tilesIn(app, 'Work')).toHaveText(titles);
  return app;
}

test('a tab is dragged into Inactive and out again; sections are restored, and restored and opened', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one', 'two', 'three', 'four']);
  await expect(bar(app)).toBeInViewport({ ratio: 1 });
  for (const title of ['one', 'two', 'three']) await drag(app, tile(app, title), bar(app));
  await expect(toggle(app)).toHaveText('Inactive3');
  await expect.poll(() => urls(b)).not.toContain(`${site}/one`);
  await expect(entry(app, 'one')).toHaveCount(0);
  await toggle(app).click();
  await expect(section(app, 'Work').locator('[data-inactive-id]')).toHaveText([/^three/, /^two/, /^one/]);
  await expect(section(app, 'Work')).toBeInViewport();

  await drag(app, entry(app, 'two'), tile(app, 'four'), 0.5, 0.1);
  await expect(tilesIn(app, 'Work')).toHaveText(['two', 'four']);
  expect((await b.tile('two'))!.status).toBe('ghost');
  expect(await urls(b)).not.toContain(`${site}/two`);

  await drag(app, entry(app, 'three'), app.locator('[data-board="tabs"] [data-column="3"]'), 0.5, 0.3);
  await expect(group(app, 'Untitled').locator('button[data-tab-id]')).toHaveText(['three']);

  await app.getByRole('button', { name: 'Restore Work', exact: true }).click();
  await expect(tilesIn(app, 'Work')).toHaveText(['one', 'two', 'four']);
  await expect(toggle(app)).toHaveText('Inactive0');
  expect(await urls(b)).not.toContain(`${site}/one`);

  await group(app, 'Work').hover();
  await group(app, 'Work').getByRole('button', { name: 'Options of Work' }).click();
  await app.getByRole('menuitem', { name: 'Move to Inactive' }).click();
  await expect(group(app, 'Work')).toHaveCount(0);
  await app.getByRole('button', { name: 'Restore and open Work' }).click();
  await expect.poll(() => urls(b)).toEqual(expect.arrayContaining([`${site}/one`, `${site}/two`, `${site}/four`]));
  await app.bringToFront();
  await expect(tilesIn(app, 'Work')).toHaveText(['one', 'two', 'four']);
});

test('the bar stays at the bottom of a long page, opening scrolls to what it holds, and deleting asks', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one', 'two']);
  const { activeWorkspaceId, groups } = (await b.state())!;
  for (let i = 0; i < 40; i++) await dispatch(app, { type: 'createGroup', workspaceId: activeWorkspaceId, title: `G${i}`, column: 0 });
  await dispatch(app, { type: 'stashTabs', tabIds: Object.values(groups).find((g) => g.title === 'Work')!.tabIds });
  await expect(toggle(app)).toHaveText('Inactive2');
  const height = await app.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight]);
  expect(height[0]).toBeGreaterThan(height[1]! + 500);
  expect(await app.evaluate(() => window.scrollY)).toBe(0);
  await expect(bar(app)).toBeInViewport({ ratio: 1 });
  await toggle(app).click();
  await expect(entry(app, 'one')).toBeInViewport({ ratio: 1 });
  await expect(bar(app)).toBeInViewport({ ratio: 1 });
  await app.evaluate(() => window.scrollTo(0, 0));
  await expect(bar(app)).toBeInViewport({ ratio: 1 });
  await toggle(app).click();
  await toggle(app).click();
  await entry(app, 'one').focus();
  await app.keyboard.press('Delete');
  await expect(app.getByRole('dialog')).toContainText("can't be undone");
  await app.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(toggle(app)).toHaveText('Inactive1');
  await expect(toggle(app)).toBeFocused();
  expect(await b.tile('one')).toBeUndefined();
});

test('the palette switches to tabs of any workspace, opens Inactive entries, and opens over a field', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one', 'two', 'three']);
  const { activeWorkspaceId: main, tabs } = (await b.state())!;
  const id = (title: string) => Object.values(tabs).find((t) => t.title === title)!.id;
  await dispatch(app, { type: 'stashTabs', tabIds: [id('three')] });
  await dispatch(app, { type: 'createWorkspace', name: 'Side' });
  const active = () => b.worker.evaluate(async () => (await chrome.tabs.query({ active: true })).map((t) => t.url));

  await app.keyboard.press('Control+k');
  const field = app.getByRole('combobox', { name: 'Search', exact: true }); // not the start-page field
  await expect(field).toBeFocused();
  await app.keyboard.type('two');
  await expect(app.getByRole('option').first()).toContainText('Main');
  await app.getByRole('option').first().click(); // Enter would search Google: the default row is the search
  await expect.poll(active).toContain(`${site}/two`);
  expect((await b.state())!.activeWorkspaceId).not.toBe(main);

  await app.bringToFront();
  await app.keyboard.press('Control+k');
  await app.keyboard.type('three');
  await app.getByRole('option').filter({ hasText: 'Inactive' }).click(); // Enter would search: no open tab is found strongly
  await expect.poll(active).toContain(`${site}/three`);
  expect((await b.tile('three'))!.status).toBe('open');

  await app.bringToFront();
  await app.getByRole('button', { name: 'New workspace' }).click();
  await app.keyboard.press('Control+k');
  await expect(field).toBeFocused();
  await app.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await app.keyboard.press('Control+k');
  await app.keyboard.type('switch main');
  await app.getByRole('option', { name: 'Switch to Main' }).click();
  await expect(tilesIn(app, 'Work')).toHaveText(['one', 'two', 'three']);
});

test('undo: the toast, Ctrl+Z and Recently closed reopen real tabs', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one', 'two', 'three']);
  const close = async (title: string) => {
    await tile(app, title).click({ button: 'middle' });
    await expect(tile(app, title)).toHaveCount(0);
    await expect.poll(() => urls(b)).not.toContain(`${site}/${title}`);
  };
  const isBack = async (title: string) => {
    await expect.poll(() => urls(b)).toContain(`${site}/${title}`);
    await expect(tilesIn(app, 'Work')).toHaveText(['one', 'two', 'three']);
  };
  await close('two');
  await toast(app, 'Closed two').getByRole('button', { name: 'Undo' }).click();
  await isBack('two');
  await expect(toast(app, 'Closed two')).toHaveCount(0);

  await close('three');
  await app.keyboard.press('Control+z');
  await isBack('three');

  await close('one');
  await app.getByRole('button', { name: 'Recently closed' }).click();
  await app.getByRole('button', { name: 'Restore: Closed one' }).click();
  await isBack('one');
  await app.keyboard.press('Escape');
  await expect(app.getByRole('dialog', { name: 'Recently closed' })).toHaveCount(0);
  await expect(app.getByRole('button', { name: 'Recently closed' })).toBeFocused();

  // A tab that is closed in Chrome shows no toast, but is there.
  const { chromeTabId } = (await b.tileOf('two'));
  await b.worker.evaluate((tabId) => chrome.tabs.remove(tabId), chromeTabId!);
  await expect(tile(app, 'two')).toHaveCount(0);
  await expect(app.locator('[data-toast]')).toHaveCount(0);
  await app.keyboard.press('Control+z');
  await isBack('two');
});

test('a workspace is deleted with its tabs, or they go to a chosen one; both are undone', async ({ browser_: b, site }) => {
  const app = await work(b, site, ['one', 'two']);
  const main = (await b.state())!.activeWorkspaceId;
  for (const name of ['Side', 'Third']) await dispatch(app, { type: 'createWorkspace', name });
  await dispatch(app, { type: 'selectWorkspace', id: main });
  const remove = async () => {
    await app.locator(`[data-workspace-id="${main}"]`).click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Delete workspace' }).click();
  };
  const third = async () => Object.values((await b.state())!.workspaces).find((w) => w.name === 'Third')!;

  await remove();
  await app.getByRole('combobox', { name: 'Move tabs to' }).selectOption('Third');
  await app.getByRole('dialog').getByRole('button', { name: 'Dissolve' }).click();
  await expect(app.locator(`[data-workspace-id="${main}"]`)).toHaveCount(0);
  const { ungroupedId } = await third();
  await expect.poll(async () => (await b.state())!.groups[ungroupedId]!.tabIds.length).toBeGreaterThanOrEqual(2);
  expect(await urls(b)).toContain(`${site}/one`);
  await toast(app, 'Deleted workspace Main').getByRole('button', { name: 'Undo' }).click();
  await expect(app.locator(`[data-workspace-id="${main}"]`)).toHaveCount(1);
  await app.locator(`[data-workspace-id="${main}"]`).click();
  await expect(tilesIn(app, 'Work')).toHaveText(['one', 'two']);

  await remove();
  await app.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect.poll(() => urls(b)).not.toContain(`${site}/one`);
  await expect(app.locator(`[data-workspace-id="${main}"]`)).toHaveCount(0);
  await app.keyboard.press('Control+z');
  await app.locator(`[data-workspace-id="${main}"]`).click();
  await expect(tilesIn(app, 'Work')).toHaveText(['one', 'two']);
  expect((await b.tile('one'))!.status).toBe('ghost');
});
