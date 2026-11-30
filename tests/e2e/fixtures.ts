import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AppState, Command } from '../../src/core/types';

const EXTENSION = path.resolve('dist/extension');

/** One running browser with the extension. */
export class Browser {
  private constructor(readonly context: BrowserContext, readonly worker: Worker) {}

  static async launch(profile: string, args: string[] = []): Promise<Browser> {
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium', headless: true,
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, ...args],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const browser = new Browser(context, worker);
    // The pinned app tab opens by itself: it must not be taken for a page a test opens.
    await expect.poll(() => context.pages().some((p) => p.url() === `${browser.origin}/app.html`)).toBe(true);
    return browser;
  }

  /**
   * Quits the browser. Chrome reopens pinned tabs at the next launch, before --load-extension has installed the
   * extension again: the app tab is then a blocked page, and Playwright can wait for it for ever. So it goes first.
   */
  async quit(): Promise<void> {
    await this.worker.evaluate(async () => {
      const pinned = await chrome.tabs.query({ pinned: true });
      await chrome.tabs.remove(pinned.map((t) => t.id!));
    });
    await this.context.close();
  }

  get origin(): string {
    return this.worker.url().replace('/background.js', '');
  }

  /** The app in a tab of its own. */
  async openApp(): Promise<Page> {
    const page = await this.context.newPage();
    await page.goto(`${this.origin}/app.html`);
    await expect(page.getByRole('heading', { name: 'Orchestab' })).toBeVisible();
    return page;
  }

  /** What Ctrl+T does. */
  async newTab(): Promise<Page> {
    const opened = this.context.waitForEvent('page');
    await this.worker.evaluate(() => chrome.tabs.create({}).then(() => {}));
    return opened;
  }

  state(): Promise<AppState | undefined> {
    return this.worker.evaluate(async () => (await chrome.storage.local.get('state')).state as AppState | undefined);
  }

  async tile(title: string) {
    return Object.values((await this.state())?.tabs ?? {}).find((t) => t.title === title);
  }

  /** Waits for the tile of a page that has loaded. */
  async tileOf(title: string) {
    await expect.poll(async () => (await this.tile(title))?.chromeTabId, { message: `tile ${title}` }).toBeDefined();
    return (await this.tile(title))!;
  }
}

export function dispatch(app: Page, command: Command): Promise<{ notices: string[] }> {
  return app.evaluate((c) => chrome.runtime.sendMessage({ type: 'dispatch', command: c }), command);
}

/** The app's tile with this title. */
export const tile = (app: Page, title: string) => app.locator('button[data-tab-id]').filter({ hasText: title });

interface Fixtures {
  site: string; // a server whose pages are titled after their path
  profile: string;
  launch: (args?: string[]) => Promise<Browser>;
  browser_: Browser;
}

export const test = base.extend<Fixtures>({
  site: async ({}, use) => {
    const server = createServer((request, response) => {
      response.setHeader('content-type', 'text/html');
      response.end(`<!doctype html><title>${request.url!.slice(1)}</title><textarea></textarea><input type="password">`);
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
  },
  profile: async ({}, use) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'orchestab-e2e-'));
    await use(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },
  launch: async ({ profile }, use) => {
    const running: Browser[] = [];
    await use(async (args) => {
      const browser = await Browser.launch(profile, args);
      running.push(browser);
      return browser;
    });
    await Promise.all(running.map((b) => b.context.close()));
  },
  browser_: async ({ launch }, use) => { await use(await launch()); },
});

export { expect };
