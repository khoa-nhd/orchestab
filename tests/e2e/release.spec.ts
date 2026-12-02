import { chromium, expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { inflateRawSync } from 'node:zlib';

const run = promisify(execFile);

interface Entry { name: string; data: Buffer }

/** Reads a zip from its central directory: enough for the stored and deflated entries the packager writes. */
function readZip(zip: Buffer): Entry[] {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(start, start + size);
    entries.push({ name, data: method === 0 ? packed : inflateRawSync(packed) });
  }
  return entries;
}

test.describe('release', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(240000);

  let version = '';
  let zipPath = '';
  let folder = '';

  test.beforeAll(async () => {
    version = (JSON.parse(await readFile('package.json', 'utf8')) as { version: string }).version;
    zipPath = path.resolve('release', `orchestab-extension-${version}.zip`);
    await rm('release', { recursive: true, force: true });
    await run(process.execPath, ['scripts/package.mjs']); // what npm run package runs
    folder = await mkdtemp(path.join(tmpdir(), 'orchestab-release-'));
  });

  test.afterAll(async () => {
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  test('the zip has manifest.json at its root, the manifest version equals the package version, and the web build offers the same zip', async () => {
    const zip = await readFile(zipPath);
    const entries = readZip(zip);
    const names = entries.map((e) => e.name);
    expect(names).toContain('manifest.json');
    expect(names).toContain('app.html');
    expect(names).toContain('background.js');
    expect(names.some((n) => n.startsWith('extension/') || n.startsWith('dist/'))).toBe(false);
    const manifest = JSON.parse(entries.find((e) => e.name === 'manifest.json')!.data.toString('utf8')) as { version: string };
    expect(manifest.version).toBe(version);
    expect(await readFile(path.resolve('dist/web/orchestab-extension.zip'))).toEqual(zip);
  });

  test('the unzipped folder loads, the worker starts and nothing reports an error', async () => {
    for (const entry of readZip(await readFile(zipPath))) {
      const target = path.join(folder, 'ext', entry.name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, entry.data);
    }
    const extension = path.join(folder, 'ext');
    const log = path.join(folder, 'chrome.log');
    const context = await chromium.launchPersistentContext(path.join(folder, 'profile'), {
      channel: 'chromium', headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--enable-logging', `--log-file=${log}`],
    });
    try {
      // Chrome writes everything the pages and the worker print to its log from the first moment on, so a start-up error
      // that comes before any listener can be attached is in it. The listeners tell the same of what comes after.
      const errors: string[] = [];
      context.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      context.on('weberror', (e) => errors.push(String(e.error())));
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
      const origin = worker.url().replace('/background.js', '');
      const info = await worker.evaluate(() => ({ version: chrome.runtime.getManifest().version, lastError: chrome.runtime.lastError?.message ?? null }));
      expect(info).toEqual({ version, lastError: null });
      const app = await context.newPage();
      app.on('pageerror', (e) => errors.push(String(e)));
      await app.goto(`${origin}/app.html`);
      await expect(app.getByRole('heading', { name: 'Orchestab' })).toBeVisible();
      expect(errors).toEqual([]);
      await worker.evaluate(() => console.error('probe')); // proves that the log sees the worker
      const pinned = await worker.evaluate(async () => (await chrome.tabs.query({ pinned: true })).map((t) => t.id!));
      await worker.evaluate((ids) => chrome.tabs.remove(ids), pinned); // Chrome would reopen it blocked at the next launch
    } finally {
      await context.close();
    }
    const printed = (await readFile(log, 'utf8')).split(/\r?\n/).filter((line) => line.includes(':CONSOLE'));
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain('"probe"');
  });
});
