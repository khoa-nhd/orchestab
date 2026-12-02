import type { Page } from '@playwright/test';
import { dispatch, expect, test, tile, type Browser } from './fixtures';

/** Pages in tabs of their own; they load in the background. */
async function open(b: Browser, site: string, ...titles: string[]): Promise<void> {
  for (const title of titles) await b.worker.evaluate((url) => chrome.tabs.create({ url, active: false }).then(() => {}), `${site}/${title}`);
  for (const title of titles) await b.tileOf(title);
}

const toasts = (pages: Page[]) => Promise.all(pages.map((p) => p.locator('.toasts').textContent()));

test('a notice of the engine shows once, on one page', async ({ browser_: b }) => {
  const app = await b.openApp();
  const pages = b.context.pages().filter((p) => p.url() === `${b.origin}/app.html`);
  expect(pages).toHaveLength(2); // Playwright calls both of them visible
  await b.worker.evaluate(() => chrome.storage.session.set({ notices: [{ at: Date.now(), message: 'From behind' }] }));
  await expect.poll(async () => (await toasts(pages)).filter((t) => t === 'From behind')).toHaveLength(1);
  await app.reload();
  await expect(app.getByRole('heading', { name: 'Orchestab' })).toBeVisible();
  await app.waitForTimeout(300);
  expect(await app.locator('.toasts').textContent()).toBe('');
});

test('menus, renaming and the + field with a real layout and focus', async ({ browser_: b, site }) => {
  await open(b, site, 'one', 'two');
  const app = await b.openApp();
  const { id, groupId } = await b.tileOf('two');

  await tile(app, 'two').click({ button: 'right' });
  await app.getByRole('menuitem', { name: 'Move to', exact: true }).hover();
  await app.getByRole('menuitem', { name: 'New group' }).click();
  await expect(app.getByRole('textbox', { name: 'Group name' })).toBeFocused();
  await app.keyboard.type('Đọc sau');
  await app.keyboard.press('Enter');
  const section = app.locator('section', { has: app.getByRole('heading', { name: 'Đọc sau' }) });
  await expect(section.locator('button[data-tab-id]')).toHaveText(['two']);
  expect((await b.state())!.tabs[id]!.groupId).not.toBe(groupId);

  await section.getByRole('button', { name: 'Open a page in Đọc sau' }).click();
  await app.keyboard.type(`${site}/three`);
  await app.keyboard.press('Enter');
  await expect(section.locator('button[data-tab-id]')).toHaveText(['two', 'three']);

  await app.bringToFront();
  const main = app.getByRole('button', { name: 'Main' });
  await main.dblclick();
  await app.keyboard.press('Control+a');
  await app.keyboard.type('Home');
  await app.keyboard.press('Enter');
  const home = app.getByRole('button', { name: 'Home', exact: true });
  await expect(home).toBeFocused();
  await expect(home).toHaveCSS('opacity', '1');

  await tile(app, 'three').focus();
  await app.keyboard.press('Delete');
  await expect(section.locator('button[data-tab-id]')).toHaveText(['two']);
  await expect(tile(app, 'two')).toBeFocused();
  await tile(app, 'two').click({ button: 'middle' });
  await expect(section.getByText('This group is empty.')).toBeVisible();
});

test('the way into a submenu may cross other items, and panel buttons stay while their menu is open', async ({ browser_: b, site }) => {
  await open(b, site, 'one');
  const app = await b.openApp();
  await dispatch(app, { type: 'createGroup', workspaceId: (await b.state())!.activeWorkspaceId, title: 'Target' });
  await expect(app.getByRole('heading', { name: 'Target' })).toBeVisible();
  await tile(app, 'one').click({ button: 'right' });
  const centre = async (name: string) => {
    const box = (await app.getByRole('menuitem', { name, exact: true }).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  await app.getByRole('menuitem', { name: 'Move to', exact: true }).hover();
  const target = await centre('New group');
  await app.mouse.move(...await centre('Move to Inactive'), { steps: 3 });
  await app.mouse.move(...target, { steps: 4 });
  await app.waitForTimeout(500);
  await expect(app.getByRole('menuitem', { name: 'New group' })).toBeFocused();
  await app.keyboard.press('ArrowLeft');
  await expect(app.getByRole('menuitem', { name: 'Move to', exact: true })).toBeFocused();
  await app.keyboard.press('Escape');

  const actions = app.locator('section', { has: app.getByRole('heading', { name: 'Target' }) }).locator('.panel-actions');
  await app.getByRole('button', { name: 'Options of Target' }).click();
  await app.mouse.move(700, 500);
  await app.waitForTimeout(400); // longer than the fade
  await expect(actions).toHaveCSS('opacity', '1');
  await app.keyboard.press('Escape');
});

test('menus stay on the screen, and twenty workspaces do not widen the page', async ({ browser_: b, site }) => {
  await open(b, site, 'one');
  const app = await b.openApp();
  await app.setViewportSize({ width: 900, height: 420 });
  const first = (await b.state())!.activeWorkspaceId;
  for (let i = 0; i < 20; i++) await dispatch(app, { type: 'createWorkspace', name: `Workspace ${i}` });
  await expect(app.getByRole('button', { name: 'Workspace 19' })).toBeInViewport(); // it is selected
  expect(await app.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await expect(app.getByRole('button', { name: 'Settings' })).toBeInViewport({ ratio: 1 });

  const strip = app.getByRole('button', { name: 'Workspace 10' });
  await strip.hover();
  const left = () => app.locator('.workspace-strip').evaluate((e) => e.scrollLeft);
  const before = await left();
  await app.mouse.wheel(0, -200);
  await expect.poll(left).toBeLessThan(before);

  await dispatch(app, { type: 'selectWorkspace', id: first });
  await tile(app, 'one').click({ button: 'right' });
  await app.getByRole('menuitem', { name: 'Move to', exact: true }).click();
  const viewport = app.viewportSize()!;
  for (const menu of await app.getByRole('menu').all()) {
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  }
  await app.keyboard.press('End');
  await expect(app.getByRole('menuitem', { name: 'Workspace 19' })).toBeInViewport();
});

test('the theme setting decides, "system" follows the browser', async ({ browser_: b }) => {
  const app = await b.openApp();
  const background = () => app.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  const [light, dark] = ['rgb(247, 247, 248)', 'rgb(11, 12, 15)'];
  await app.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).toBe(dark);
  await app.emulateMedia({ colorScheme: 'light' });
  expect(await background()).toBe(light);
  await dispatch(app, { type: 'updateSettings', patch: { theme: 'dark' } });
  await expect.poll(background).toBe(dark);
  await app.emulateMedia({ colorScheme: 'dark' });
  await dispatch(app, { type: 'updateSettings', patch: { theme: 'light' } });
  await expect.poll(background).toBe(light);
  // The Vietnamese letters come from a file of their own.
  expect(await app.evaluate(async () => (await document.fonts.load("13px 'Inter Variable'", 'Đườ')).length)).toBe(2);
});

test('at 390 px the top bar fits and shows the whole workspace tab', async ({ browser_: b }) => {
  const app = await b.openApp();
  await app.setViewportSize({ width: 390, height: 800 });
  const tab = app.locator('.workspace-tab', { hasText: 'Main' });
  const fit = await tab.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const strip = el.closest('.workspace-strip')!.getBoundingClientRect();
    const bar = el.closest('header')!;
    return {
      whole: el.scrollWidth <= el.clientWidth && box.left >= strip.left && box.right <= strip.right + 0.5,
      barFits: bar.scrollWidth <= bar.clientWidth,
    };
  });
  expect(fit).toEqual({ whole: true, barFits: true });
  for (const name of ['Search', 'Frequent', 'Settings', 'New workspace']) await expect(app.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(app.getByRole('heading', { name: 'Orchestab' })).toBeAttached(); // still named for screen readers
});

test('the start page field suggests a visited page from history', async ({ browser_: b, site }) => {
  const title = 'orchestab-history-probe';
  const app = await b.openApp();
  await dispatch(app, { type: 'updateSettings', patch: { googleSuggestions: false } }); // no network in the test
  const visit = await b.context.newPage();
  await visit.goto(`${site}/${title}`);
  await visit.close(); // the visit stays in Chrome's history
  const field = app.getByRole('combobox', { name: 'Search Google or type a URL' });
  await field.fill('orchestab-history');
  await expect(app.getByRole('listbox', { name: 'Suggestions' }).getByRole('option').filter({ hasText: title }).first()).toBeVisible();
});
