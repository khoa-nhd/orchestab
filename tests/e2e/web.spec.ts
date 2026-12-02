import { chromium, expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { apply } from '../../src/core/apply';
import { createInitialState } from '../../src/core/defaults';
import type { AppState, Command } from '../../src/core/types';

const WEB = path.resolve('dist/web');
const FOLDER = '/any/folder/'; // the page works from wherever it is put
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.zip': 'application/zip',
};

type Handler = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>;

async function serve(handler: Handler): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => void handler(request, response));
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => { server.close(resolve); });
    },
  };
}

/** A site whose pages are titled after their path. */
const site = (headers: Record<string, string>): Handler => (request, response) => {
  response.writeHead(request.url === '/favicon.ico' ? 404 : 200, { 'content-type': 'text/html', ...headers });
  response.end(`<!doctype html><title>${request.url!.slice(1)}</title>`);
};

interface Fixtures {
  app: { url: string; zip: { there: boolean } }; // dist/web, in a folder; the extension's zip beside it when there
  plain: string; // an ordinary site
  coop: string; // a site sending Cross-Origin-Opener-Policy: same-origin-allow-popups
  context: BrowserContext; // Playwright's Chromium, a profile of its own; pop-ups allowed, as Playwright does
  launch: (options?: { popupBlocker?: boolean }) => Promise<BrowserContext>;
}

const test = base.extend<Fixtures>({
  app: async ({}, use) => {
    const zip = { there: false };
    const server = await serve(async (request, response) => {
      const { pathname } = new URL(request.url!, 'http://x');
      const file = pathname === FOLDER ? 'index.html' : pathname.slice(FOLDER.length);
      if (!pathname.startsWith(FOLDER) || file.includes('..')) {
        response.writeHead(404).end();
        return;
      }
      if (file === 'orchestab-extension.zip') {
        response.writeHead(zip.there ? 200 : 404, { 'content-type': TYPES['.zip']! }).end(zip.there ? 'PK' : undefined);
        return;
      }
      try {
        const body = await readFile(path.join(WEB, file));
        response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
        response.end(request.method === 'HEAD' ? undefined : body);
      } catch {
        response.writeHead(404).end();
      }
    });
    await use({ url: `${server.origin}${FOLDER}`, zip });
    await server.close();
  },
  plain: async ({}, use) => {
    const server = await serve(site({}));
    await use(server.origin);
    await server.close();
  },
  coop: async ({}, use) => {
    const server = await serve(site({ 'cross-origin-opener-policy': 'same-origin-allow-popups' }));
    await use(server.origin);
    await server.close();
  },
  launch: async ({}, use) => {
    const running: BrowserContext[] = [];
    await use(async ({ popupBlocker = false } = {}) => {
      const browser = await chromium.launch({
        channel: 'chromium', headless: true, ...(popupBlocker ? { ignoreDefaultArgs: ['--disable-popup-blocking'] } : {}),
      });
      const context = await browser.newContext();
      running.push(context);
      return context;
    });
    for (const context of running) await context.browser()!.close();
  },
  context: async ({ launch }, use) => { await use(await launch()); },
});

async function openApp(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Orchestab' })).toBeVisible();
  return page;
}

const tiles = (app: Page) => app.locator('button[data-tab-id]');
const toasts = (app: Page) => app.locator('.toasts');

/** Opens a site from Ungrouped's "Open a page", as a user does; gives the window it opened in. */
async function openSite(app: Page, url: string): Promise<Page> {
  await app.getByRole('button', { name: 'Open a page in Ungrouped' }).click();
  const opened = app.context().waitForEvent('page');
  await app.getByRole('textbox', { name: 'Search or enter address' }).fill(url);
  await app.keyboard.press('Enter');
  const page = await opened;
  await expect(page).toHaveTitle(new URL(url).pathname.slice(1));
  return page;
}

/** Waits a moment and tells whether a page opened meanwhile. */
async function opensPage(context: BrowserContext, act: () => Promise<void>): Promise<Page | null> {
  const opened = context.waitForEvent('page', { timeout: 1_500 }).catch(() => null);
  await act();
  return opened;
}

/** A first state, and what each step makes of it. */
function stateAfter(...steps: ((state: AppState) => Command)[]): AppState {
  let n = 0;
  const ctx = { now: Date.now(), newId: () => `seed-${++n}` };
  return steps.reduce((state, step) => apply(state, step(state), ctx).state, createInitialState(ctx));
}

/** Loads the page again with this state saved. */
async function seed(app: Page, state: AppState): Promise<void> {
  await app.evaluate((json) => localStorage.setItem('orchestab.state', json), JSON.stringify(state));
  await app.reload();
  await expect(app.getByRole('heading', { name: 'Orchestab' })).toBeVisible();
}

test('a normal site is refocused, not reopened; a site sending COOP same-origin-allow-popups opens again', async ({ context, app, plain, coop }) => {
  const page = await openApp(context, app.url);
  const site = await openSite(page, `${plain}/plain`);
  await site.evaluate(() => { (window as { mark?: number }).mark = 1; });

  await page.bringToFront();
  expect(await opensPage(context, () => tiles(page).first().click())).toBeNull();
  expect(context.pages()).toHaveLength(2);
  expect(await site.evaluate(() => (window as { mark?: number }).mark)).toBe(1); // not loaded again
  expect(site.url()).toBe(`${plain}/plain`);

  const isolated = await openSite(page, `${coop}/coop`);
  expect(context.pages()).toHaveLength(3);
  await page.bringToFront();
  const again = await opensPage(context, () => tiles(page).nth(1).click());
  expect(again).not.toBeNull();
  await expect(again!).toHaveTitle('coop');
  expect(isolated.isClosed()).toBe(false);
  expect(context.pages()).toHaveLength(4);
});

test('reload keeps the state; two pages follow each other through the storage event', async ({ context, app, plain }) => {
  const first = await openApp(context, app.url);
  const site = await openSite(first, `${plain}/kept`);
  await first.reload();
  await expect(tiles(first)).toHaveCount(1);

  const second = await openApp(context, app.url);
  await expect(tiles(second)).toHaveCount(1);
  await tiles(second).first().click({ button: 'middle' }); // closes it; this page holds no window to close
  await expect(tiles(first)).toHaveCount(0);
  expect(site.isClosed()).toBe(false); // best effort: only the page that opened it can close it
  expect(context.pages()).toHaveLength(3); // and no blank window was opened to look for it

  await second.getByRole('button', { name: 'New workspace' }).click();
  await second.keyboard.type('Elsewhere');
  await second.keyboard.press('Enter');
  await expect(first.getByRole('button', { name: 'Elsewhere' })).toBeVisible();
});

test('a blocked pop-up is told', async ({ launch, app, plain }) => {
  const context = await launch({ popupBlocker: true });
  const page = await openApp(context, app.url);
  await seed(page, stateAfter(
    () => ({ type: 'openUrl', url: `${plain}/one` }),
    () => ({ type: 'openUrl', url: `${plain}/two` }),
    (state) => ({ type: 'stashTabs', tabIds: Object.keys(state.tabs) }),
  ));
  await page.getByRole('button', { name: /^Inactive/ }).click();
  // One click opens one window: Chrome blocks the second.
  const opened = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Restore and open Ungrouped' }).click();
  await expect(await opened).toHaveTitle(/one|two/);
  await expect(toasts(page)).toContainText('Allow pop-ups for this site');
  expect(context.pages()).toHaveLength(2);
});

test('addresses other than http and https are not opened', async ({ context, app }) => {
  const page = await openApp(context, app.url);
  const state = stateAfter();
  const ungrouped = state.workspaces[state.activeWorkspaceId]!.ungroupedId;
  // A javascript: tile cannot come in through the app; here it is written into the storage directly.
  for (const [id, url] of [['a', 'chrome://settings/'], ['b', 'file:///C:/Windows/win.ini'], ['c', 'javascript:alert(1)']] as const) {
    state.tabs[id] = {
      id, groupId: ungrouped, url, title: `hostile ${id}`, status: 'open', active: false, pinned: false, audible: false,
      dirty: false, neverSleep: false, lastActiveAt: 0,
    };
    state.groups[ungrouped]!.tabIds.push(id);
  }
  await seed(page, state);
  await expect(tiles(page)).toHaveCount(3);
  for (const id of ['a', 'b', 'c']) {
    expect(await opensPage(context, () => page.locator(`button[data-tab-id="${id}"]`).click())).toBeNull();
    await expect(toasts(page)).toContainText("This address can't be opened from the web version");
  }
  expect(context.pages()).toHaveLength(1);
});

test('install banner: what the extension adds, the steps, the download only when it is there', async ({ context, app }) => {
  const page = await openApp(context, app.url);
  await expect(page.getByText(/Open a page to start, import your bookmarks, or install the extension/)).toBeVisible();
  const banner = page.getByRole('region', { name: 'Install the extension' });
  await expect(banner).toContainText('switch back to any open tab');

  await banner.getByRole('button', { name: 'How to install' }).click();
  const help = page.getByRole('dialog', { name: 'Install the Chrome extension' });
  await expect(help.getByRole('listitem')).toHaveCount(3);
  await expect(help).toContainText('chrome://extensions');
  await expect(help.getByRole('button', { name: 'Close' })).toBeFocused();
  await expect(help.getByRole('link', { name: /Download/ })).toHaveCount(0);
  await help.getByRole('button', { name: 'Close' }).click();

  app.zip.there = true;
  await banner.getByRole('button', { name: 'How to install' }).click();
  await expect(help.getByRole('link', { name: /Download/ })).toHaveAttribute('href', './orchestab-extension.zip');
  await page.keyboard.press('Escape');

  await banner.getByRole('button', { name: 'Dismiss' }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Orchestab' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Install the extension' })).toHaveCount(0);
});

test('at 390 px the top bar fits and shows the whole workspace tab', async ({ context, app }) => {
  const page = await openApp(context, app.url);
  await page.setViewportSize({ width: 390, height: 800 });
  const tab = page.locator('.workspace-tab', { hasText: 'Main' });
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
  for (const name of ['Search', 'Frequent', 'Settings', 'New workspace']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Orchestab' })).toBeAttached(); // still named for screen readers
});

test('Settings in the web version offer no sleep, idle-tab Inactive, Chrome group sync, pinned tab or New Tab options', async ({ context, app }) => {
  const page = await openApp(context, app.url);
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByRole('heading', { name: 'Backup' })).toBeVisible();
  for (const name of ['Put idle tabs to sleep', 'Sync Chrome tab groups', 'Pinned Orchestab tab', 'Open Orchestab in new tabs']) {
    await expect(settings.getByRole('switch', { name })).toHaveCount(0);
  }
  await expect(settings.getByText('Sleep after')).toHaveCount(0);
  await expect(settings.getByRole('switch', { name: 'Move idle tabs to Inactive' })).toHaveCount(0);
  await expect(settings.getByText('Never sleep on')).toHaveCount(0);
  await expect(settings.getByRole('heading', { name: 'Tabs & memory' })).toHaveCount(0);
  await expect(settings.getByRole('heading', { name: 'Chrome' })).toHaveCount(0);
  await expect(settings.getByText('Ctrl+K')).toBeVisible();
  await expect(settings.getByText(/Alt\+Q/)).toHaveCount(0); // the extension's shortcut
});

test('the web bundle has no extension code and loads by relative paths', async () => {
  const files = await readdir(WEB, { recursive: true });
  expect(files).toContain('index.html');
  expect(files).not.toContain('manifest.json');
  for (const file of files.filter((f) => f.endsWith('.js'))) {
    const code = await readFile(path.join(WEB, file), 'utf8');
    expect(code, file).not.toMatch(/\bchrome\.(runtime|storage|tabs|tabGroups|windows|alarms|scripting|action|commands)\b/);
  }
  const html = await readFile(path.join(WEB, 'index.html'), 'utf8');
  expect([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u!.startsWith('./'))).toEqual([]);
});
