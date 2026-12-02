import type { Locator, Page } from '@playwright/test';
import type { Widget } from '../../src/core/types';
import { dispatch, expect, test, tile, type Browser } from './fixtures';

const toggle = (app: Page) => app.getByRole('button', { name: 'Frequent', exact: true });
const region = (app: Page) => app.locator('#frequent');
const panel = (app: Page, title: string) => app.locator('section', { has: app.getByRole('heading', { name: title, exact: true }) });
const linksIn = (app: Page, title: string) => panel(app, title).locator('button[data-link-id]');
const widgets = async (b: Browser) => Object.values((await b.state())!.widgets);
const widget = async <K extends Widget['kind']>(b: Browser, kind: K) => (
  (await widgets(b)).find((w) => w.kind === kind) as Extract<Widget, { kind: K }> | undefined
);
const pagesAt = (b: Browser, url: string) => b.worker.evaluate(async (u) => (await chrome.tabs.query({})).filter((t) => t.url === u).length, url);

async function openFrequent(app: Page): Promise<void> {
  await toggle(app).click();
  await expect(toggle(app)).toHaveAttribute('aria-expanded', 'true');
  await expect(region(app)).toHaveAttribute('data-settled');
}

async function add(app: Page, kind: string): Promise<void> {
  await app.getByRole('button', { name: 'Add to Frequent' }).click();
  await app.getByRole('menuitem', { name: kind, exact: true }).click();
}

async function point(of: Locator, x: number, y: number): Promise<[number, number]> {
  const box = (await of.boundingBox())!;
  return [box.x + box.width * x, box.y + box.height * y];
}
async function drag(app: Page, from: Locator, to: Locator, x = 0.5, y = 0.5): Promise<void> {
  await app.mouse.move(...await point(from, 0.4, 0.5));
  await app.mouse.down();
  await app.mouse.move(...await point(to, x, y), { steps: 8 });
}

async function tabIn(b: Browser, site: string, title: string): Promise<void> {
  await b.worker.evaluate((url) => chrome.tabs.create({ url, active: false }).then(() => {}), `${site}/${title}`);
  await b.tileOf(title);
}

test('links: added by hand, a click opens a real tab every time, a tab dropped among them stays', async ({ browser_: b, site }) => {
  await tabIn(b, site, 'dragged');
  const app = await b.openApp();
  const errors: Error[] = [];
  app.on('pageerror', (e) => errors.push(e));
  await openFrequent(app);
  await add(app, 'Links');
  await panel(app, 'Links').locator('.link-button').click();
  await expect(app.getByRole('textbox', { name: 'Address' })).toBeFocused();
  await app.keyboard.type(`${site}/pinned`);
  await app.keyboard.press('Tab');
  await app.keyboard.type('Của tôi');
  await app.keyboard.press('Enter');
  await expect(linksIn(app, 'Links')).toHaveText(['Của tôi']);

  for (const [n, button] of (['left', 'middle'] as const).entries()) {
    await app.bringToFront();
    await linksIn(app, 'Links').click({ button });
    await expect.poll(() => pagesAt(b, `${site}/pinned`)).toBe(n + 1);
  }
  const state = (await b.state())!;
  const ungrouped = state.workspaces[state.activeWorkspaceId]!.ungroupedId;
  const opened = Object.values(state.tabs).filter((t) => t.url === `${site}/pinned`);
  expect(opened.map((t) => t.groupId)).toEqual([ungrouped, ungrouped]);

  await app.bringToFront();
  await drag(app, tile(app, 'dragged'), linksIn(app, 'Links'), 0.5, 0.2);
  await expect(app.locator('.drop-mark')).toHaveAttribute('data-kind', 'line');
  await app.mouse.up();
  await expect(linksIn(app, 'Links')).toHaveText(['dragged', 'Của tôi']);
  await expect(tile(app, 'dragged')).toBeVisible();
  expect(await pagesAt(b, `${site}/dragged`)).toBe(1);

  // Links change places.
  await app.waitForTimeout(100); // dnd-kit swallows clicks for a moment
  await drag(app, linksIn(app, 'Links').nth(0), linksIn(app, 'Links').nth(1), 0.5, 0.8);
  await app.mouse.up();
  await expect(linksIn(app, 'Links')).toHaveText(['Của tôi', 'dragged']);
  expect(errors).toEqual([]);
});

test('a link clicked on the New Tab page opens in its place', async ({ browser_: b, site }) => {
  const app = await b.openApp();
  await dispatch(app, { type: 'createWidget', workspaceId: (await b.state())!.activeWorkspaceId, board: 'frequent', kind: 'links' });
  await dispatch(app, {
    type: 'addLinks', widgetId: (await widget(b, 'links'))!.id, index: 0, links: [{ url: `${site}/pinned`, title: 'Pinned' }],
  });
  const tab = await b.newTab();
  await expect(toggle(tab)).toHaveAttribute('aria-expanded', 'false');
  await openFrequent(tab);
  await linksIn(tab, 'Links').click();
  await expect(tab).toHaveURL(`${site}/pinned`);
  expect(await pagesAt(b, `${site}/pinned`)).toBe(1);
});

test('during a drag the button opens Frequent, and the tab goes into it', async ({ browser_: b, site }) => {
  await tabIn(b, site, 'one');
  const app = await b.openApp();
  await drag(app, tile(app, 'one'), toggle(app));
  await expect(toggle(app)).toHaveAttribute('aria-expanded', 'true');
  await expect(region(app)).toHaveAttribute('data-settled');
  await app.mouse.move(...await point(app.locator('[data-board="frequent"]'), 0.3, 0.5), { steps: 4 });
  await expect(app.locator('.drop-mark')).toHaveAttribute('data-kind', 'box');
  await app.mouse.up();
  await expect(linksIn(app, 'Links')).toHaveText(['one']);
  await expect(tile(app, 'one')).toBeVisible();
});

test('a note goes from Frequent to the tab board and back, with what was just typed; its text can be selected', async ({ browser_: b }) => {
  const app = await b.openApp();
  await openFrequent(app);
  await add(app, 'Note');
  const text = app.getByRole('textbox', { name: 'Note' });
  const height = (await text.boundingBox())!.height;
  await text.click();
  await app.keyboard.type('Ghi chú\n2\n3\n4\n5\n6');
  expect((await text.boundingBox())!.height).toBeGreaterThan(height + 30);
  expect(await text.evaluate((e) => e.scrollHeight <= e.clientHeight)).toBe(true);
  await drag(app, panel(app, 'Note').locator('.panel-title'), app.locator('[data-board="tabs"] [data-column="2"]'));
  await expect(app.locator('.drop-mark')).toBeVisible();
  await app.mouse.up();
  await expect(app.locator('[data-board="tabs"] [data-column="2"]').getByRole('textbox', { name: 'Note' })).toHaveValue('Ghi chú\n2\n3\n4\n5\n6');
  await expect.poll(async () => (await widget(b, 'note'))?.text).toBe('Ghi chú\n2\n3\n4\n5\n6');

  await text.dblclick({ position: { x: 20, y: 12 } });
  expect(await text.evaluate((e: HTMLTextAreaElement) => e.value.slice(e.selectionStart, e.selectionEnd).trim())).toBe('Ghi');
  await app.waitForTimeout(100);
  await drag(app, panel(app, 'Note').locator('.panel-title'), app.locator('[data-board="frequent"] [data-column="1"]'));
  await app.mouse.up();
  await expect(region(app).getByRole('textbox', { name: 'Note' })).toHaveValue(/Ghi chú/);
});

test('a note keeps what was typed just before its page was reloaded or closed', async ({ browser_: b }) => {
  const app = await b.openApp();
  await dispatch(app, { type: 'createWidget', workspaceId: (await b.state())!.activeWorkspaceId, board: 'tabs', kind: 'note' });
  await app.getByRole('textbox', { name: 'Note' }).fill('reloaded');
  await app.reload();
  await expect(app.getByRole('textbox', { name: 'Note' })).toHaveValue('reloaded');
  await app.getByRole('textbox', { name: 'Note' }).fill('closed');
  await app.close();
  await expect.poll(async () => (await widget(b, 'note'))?.text).toBe('closed');
});

test('a link that is being written stays through a workspace switch, Frequent closing, and a reload', async ({ browser_: b, site }) => {
  const app = await b.openApp();
  const main = (await b.state())!.activeWorkspaceId;
  await dispatch(app, { type: 'createWorkspace', name: 'Side' });
  await dispatch(app, { type: 'selectWorkspace', id: main });
  await openFrequent(app);
  await add(app, 'Links');
  await panel(app, 'Links').locator('.link-button').click();
  await app.keyboard.type(`${site}/kept`);
  const address = app.getByRole('textbox', { name: 'Address' });
  await app.getByRole('textbox', { name: 'Title' }).fill('Giữ lại');
  await app.getByRole('button', { name: 'Side' }).click();
  await expect(address).toHaveCount(0);
  await app.getByRole('button', { name: 'Main' }).click();
  await expect(address).toHaveValue(`${site}/kept`);
  await toggle(app).click();
  await expect(address).toHaveCount(0);
  await openFrequent(app);
  await expect(address).toHaveValue(`${site}/kept`);
  await app.reload();
  await openFrequent(app);
  await expect(app.getByRole('textbox', { name: 'Title' })).toHaveValue('Giữ lại');
  await expect(toggle(app)).toBeFocused(); // it does not take the focus
  await app.getByRole('button', { name: 'Save' }).click();
  await expect(linksIn(app, 'Links')).toHaveText(['Giữ lại']);
  await expect(address).toHaveCount(0);
  await app.reload();
  await openFrequent(app);
  await expect(linksIn(app, 'Links')).toHaveText(['Giữ lại']);
  await expect(address).toHaveCount(0);
});

test('a bookmark file becomes links; the page alone scrolls, and covers all of it', async ({ browser_: b, site }) => {
  await tabIn(b, site, 'one');
  const app = await b.openApp();
  await openFrequent(app);
  const links = Array.from({ length: 80 }, (_, i) => `<DT><A HREF="${site}/b${i}">Bookmark ${i}</A>`).join('\n');
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
${links}
        <DT><A HREF="javascript:alert(1)">Bad</A>
        <DT><H3>Đọc sau</H3>
        <DL><p>
            <DT><A HREF="${site}/deep">Deep</A>
        </DL><p>
    </DL><p>
</DL><p>
`;
  const choosing = app.waitForEvent('filechooser');
  await app.getByRole('button', { name: 'Import bookmarks' }).click();
  await (await choosing).setFiles({ name: 'bookmarks.html', mimeType: 'text/html', buffer: Buffer.from(html) });
  await expect(linksIn(app, 'Bookmarks bar')).toHaveCount(80);
  await expect(linksIn(app, 'Bookmarks bar / Đọc sau')).toHaveText(['Deep']);

  await app.locator('input[type="file"]').setInputFiles({ name: 'x.html', mimeType: 'text/html', buffer: Buffer.from('<p>no</p>') });
  await expect(app.getByText('That file has no bookmarks')).toBeVisible();
  expect(await widgets(b)).toHaveLength(2);

  const found = await app.evaluate(() => {
    const frequent = document.querySelector('#frequent')!;
    const scrolling = [frequent, ...frequent.querySelectorAll('*')].filter((e) => {
      const { overflowY, maxHeight } = getComputedStyle(e);
      return /auto|scroll/.test(overflowY) || maxHeight !== 'none'
        || (e.matches('.frequent, .frequent-slide, .frequent-body, .board, .board-column') && overflowY !== 'visible');
    });
    const bottom = (e: Element) => e.getBoundingClientRect().bottom + window.scrollY;
    return {
      scrolling: scrolling.map((e) => e.className),
      page: document.documentElement.scrollHeight,
      lastLink: Math.max(...[...document.querySelectorAll('[data-link-id]')].map(bottom)),
      frequent: bottom(frequent),
      tabs: document.querySelector('[data-board="tabs"]')!.getBoundingClientRect().top + window.scrollY,
      lastTab: Math.max(...[...document.querySelectorAll('[data-tab-id]')].map(bottom)),
    };
  });
  expect(found.scrolling).toEqual([]);
  expect(found.lastLink).toBeGreaterThan(2000);
  expect(found.frequent).toBeGreaterThanOrEqual(found.lastLink);
  expect(found.tabs).toBeGreaterThanOrEqual(found.frequent - 1);
  expect(found.page).toBeGreaterThanOrEqual(found.lastTab);

  // Opened from further down, it is seen.
  await toggle(app).click();
  await expect(app.locator('[data-link-id]')).toHaveCount(0);
  await app.evaluate(() => { document.body.style.paddingBottom = '2000px'; window.scrollTo(0, 900); });
  await openFrequent(app);
  await expect(app.getByRole('button', { name: 'Import bookmarks' })).toBeInViewport();
});

test('closed, nothing in Frequent is reached with Tab; the F key and motion', async ({ browser_: b }) => {
  const app = await b.openApp();
  await expect(region(app)).toBeAttached(); // the board, and with it the F key, comes a moment after the top bar
  await app.keyboard.press('f');
  await expect(toggle(app)).toHaveAttribute('aria-expanded', 'true');
  await expect(app.getByRole('region', { name: 'Frequent' })).toBeVisible();
  await app.getByRole('button', { name: 'Import bookmarks' }).focus();
  await app.keyboard.press('f');
  await expect(toggle(app)).toBeFocused();
  await expect.poll(() => region(app).evaluate((e) => e.getBoundingClientRect().height)).toBeLessThanOrEqual(1);
  for (let i = 0; i < 12; i++) {
    await app.keyboard.press('Tab');
    expect(await app.evaluate(() => document.querySelector('#frequent')!.contains(document.activeElement))).toBe(false);
  }
  await app.emulateMedia({ reducedMotion: 'reduce' });
  await toggle(app).click();
  expect(await region(app).evaluate((e) => getComputedStyle(e).transitionDuration)).toBe('0s');
});
