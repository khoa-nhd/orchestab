import type { Locator, Page } from '@playwright/test';
import type { Id } from '../../src/core/types';
import { dispatch, expect, test, tile, type Browser } from './fixtures';

/** Pages in tabs of their own; they load in the background. */
async function open(b: Browser, site: string, ...titles: string[]): Promise<void> {
  for (const title of titles) await b.worker.evaluate((url) => chrome.tabs.create({ url, active: false }).then(() => {}), `${site}/${title}`);
  for (const title of titles) await b.tileOf(title);
}

const section = (app: Page, title: string) => app.locator('section', { has: app.getByRole('heading', { name: title, exact: true }) });
const tilesIn = (app: Page, title: string) => section(app, title).locator('button[data-tab-id]');

/** A group in a column; gives its id. */
async function group(b: Browser, app: Page, title: string, column: number, tabs: string[], color: 'blue' | 'green' = 'blue'): Promise<Id> {
  const tabIds = await Promise.all(tabs.map(async (t) => (await b.tileOf(t)).id));
  await dispatch(app, { type: 'createGroup', workspaceId: (await b.state())!.activeWorkspaceId, title, color, column, tabIds });
  await expect(tilesIn(app, title)).toHaveText(tabs);
  return Object.values((await b.state())!.groups).find((g) => g.title === title)!.id;
}

async function point(of: Locator, x: number, y: number): Promise<[number, number]> {
  const box = (await of.boundingBox())!;
  return [box.x + box.width * x, box.y + box.height * y];
}

/** Takes hold of something and moves the pointer to a point of something else, without letting go. */
async function drag(app: Page, from: Locator, to: Locator, x = 0.5, y = 0.5): Promise<void> {
  await app.mouse.move(...await point(from, 0.4, 0.5));
  await app.mouse.down();
  await app.mouse.move(...await point(to, x, y), { steps: 8 });
}
async function dragTo(app: Page, from: Locator, to: Locator, x = 0.5, y = 0.5): Promise<void> {
  await drag(app, from, to, x, y);
  await app.mouse.up();
}

const groupsOfChrome = (b: Browser) => b.worker.evaluate(async () => Object.fromEntries(await Promise.all((await chrome.tabGroups.query({})).map(
  async (g) => [g.title, (await chrome.tabs.query({ groupId: g.id })).map((t) => t.title)]))));

test('mouse: move a tile between groups, to empty space, and to a workspace tab; keyboard: move a tile with Space and arrows', async ({ browser_: b, site }) => {
  await open(b, site, 'one', 'two', 'three', 'four');
  const app = await b.openApp();
  const errors: Error[] = [];
  app.on('pageerror', (e) => errors.push(e));
  await group(b, app, 'Left', 1, ['one', 'two']);
  await group(b, app, 'Right', 2, ['three', 'four']);
  const main = (await b.state())!.activeWorkspaceId;
  await dispatch(app, { type: 'createWorkspace', name: 'Side' });
  await dispatch(app, { type: 'selectWorkspace', id: main });
  await expect(tile(app, 'one')).toBeVisible();

  await drag(app, tile(app, 'one'), tile(app, 'four'), 0.5, 0.2);
  await expect(app.getByTestId('drag-card')).toHaveText('one');
  const line = (await app.locator('.drop-mark').boundingBox())!;
  const four = (await tile(app, 'four').boundingBox())!;
  expect(Math.abs(line.y + 1 - four.y)).toBeLessThanOrEqual(1);
  await app.mouse.up();
  await expect(tilesIn(app, 'Right')).toHaveText(['three', 'one', 'four']);
  await expect(tilesIn(app, 'Left')).toHaveText(['two']);
  await expect(app.getByTestId('drag-card')).toHaveCount(0);

  // Down in its own group: the index counts the tile itself.
  await dragTo(app, tile(app, 'three'), tile(app, 'four'), 0.5, 0.9);
  await expect(tilesIn(app, 'Right')).toHaveText(['one', 'four', 'three']);
  await expect.poll(async () => (await b.state())!.groups[(await b.tileOf('one')).groupId]!.tabIds)
    .toEqual([(await b.tileOf('one')).id, (await b.tileOf('four')).id, (await b.tileOf('three')).id]);

  await drag(app, tile(app, 'four'), app.locator('[data-column="3"]'), 0.5, 0.7);
  await expect(app.locator('.drop-mark')).toHaveText('New group');
  await app.mouse.up();
  await expect(app.locator('[data-column="3"] button[data-tab-id]')).toHaveText(['four']);
  await expect.poll(async () => (await b.state())!.workspaces[main]!.boards.tabs[3]).toHaveLength(1);

  await dragTo(app, tile(app, 'one'), app.getByRole('button', { name: 'Side' }));
  await expect(tilesIn(app, 'Right')).toHaveText(['three']);
  expect(await b.worker.evaluate(() => chrome.tabs.query({ active: true }).then((t) => t.some((x) => x.title === 'one')))).toBe(false); // no click
  // dnd-kit cancels any click for 50 ms after a drag ends (core.esm.js: setTimeout(documentListeners.removeAll, 50)).
  // A person cannot click that fast; Playwright can, and then the click never reaches the tab (no selectWorkspace is sent).
  await app.waitForTimeout(100);
  await app.getByRole('button', { name: 'Side' }).click();
  await expect(tilesIn(app, 'Ungrouped')).toHaveText(['one']);
  await app.getByRole('button', { name: 'Main' }).click();

  const before = (await b.context.pages()).length;
  await tile(app, 'two').focus();
  await app.keyboard.press('Space');
  await expect(app.getByTestId('drag-card')).toHaveText('two');
  const said = app.locator('[id^="DndLiveRegion"]');
  await app.keyboard.press('ArrowRight');
  await expect(said).toHaveText('Place 1 in Right.');
  await app.keyboard.press('ArrowDown');
  await expect(said).toHaveText('Place 2 in Right.');
  await app.keyboard.press('Space');
  await expect(tilesIn(app, 'Right')).toHaveText(['three', 'two']);
  await expect(said).toHaveText('Moved two to Right.');
  await expect(tile(app, 'two')).toBeFocused();
  await app.keyboard.press('Space');
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('Escape');
  await expect(said).toHaveText('Moving was cancelled.');
  await expect(tilesIn(app, 'Right')).toHaveText(['three', 'two']);
  await app.keyboard.press('Space');
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('Enter');
  await expect(tilesIn(app, 'Right')).toHaveText(['two', 'three']);
  await expect(tile(app, 'two')).toBeFocused();
  expect(b.context.pages()).toHaveLength(before); // Space and Enter opened nothing
  await app.waitForTimeout(200);
  await app.keyboard.press('Enter'); // and now Enter does
  const two = await b.tileOf('two');
  await expect.poll(() => b.worker.evaluate(async (id) => (await chrome.tabs.get(id)).active, two.chromeTabId!)).toBe(true);
  expect(errors).toEqual([]);
});

test('closing the real tab mid-drag leaves the page working', async ({ browser_: b, site }) => { // Review Focus 4
  await open(b, site, 'one', 'two', 'three');
  const app = await b.openApp();
  const errors: Error[] = [];
  app.on('pageerror', (e) => errors.push(e));
  await group(b, app, 'Left', 1, ['one', 'two']);
  await group(b, app, 'Right', 2, ['three']);
  const { chromeTabId } = await b.tileOf('one');
  await drag(app, tile(app, 'one'), tile(app, 'three'), 0.5, 0.8);
  await expect(app.locator('.drop-mark')).toBeVisible();
  await b.worker.evaluate((id) => chrome.tabs.remove(id), chromeTabId!);
  await expect(tile(app, 'one')).toHaveCount(0);
  await expect(app.locator('.drop-mark')).toHaveCount(0);
  await app.mouse.move(...await point(tile(app, 'three'), 0.5, 0.2), { steps: 3 });
  await app.mouse.up();
  await expect(app.getByTestId('drag-card')).toHaveCount(0);
  await expect(tilesIn(app, 'Left')).toHaveText(['two']);
  await expect(tilesIn(app, 'Right')).toHaveText(['three']);

  // Of two, the one that stays goes.
  await open(b, site, 'four');
  await tile(app, 'two').click({ modifiers: ['Control'] });
  await tile(app, 'four').click({ modifiers: ['Control'] });
  const four = (await b.tileOf('four')).chromeTabId!;
  await drag(app, tile(app, 'two'), tile(app, 'three'), 0.5, 0.8);
  await b.worker.evaluate((id) => chrome.tabs.remove(id), four);
  await expect(tile(app, 'four')).toHaveCount(0);
  await app.mouse.up();
  await expect(tilesIn(app, 'Right')).toHaveText(['three', 'two']);
  expect(errors).toEqual([]);
});

test('a drag across windows\' tiles does not move Chrome windows', async ({ browser_: b, site }) => {
  await open(b, site, 'near');
  await b.worker.evaluate((url) => chrome.windows.create({ url, focused: false }).then(() => {}), `${site}/far`);
  await b.tileOf('far');
  const app = await b.openApp();
  await group(b, app, 'Near', 1, ['near']);
  await group(b, app, 'Far', 2, ['far'], 'green');
  const windows = () => b.worker.evaluate(async () => Object.fromEntries((await chrome.tabs.query({})).map((t) => [t.title, t.windowId])));
  const before = await windows();
  expect(before.near).not.toBe(before.far);
  await dragTo(app, tile(app, 'far'), tile(app, 'near'), 0.5, 0.2);
  await expect(tilesIn(app, 'Near')).toHaveText(['far', 'near']);
  await expect.poll(async () => {
    const tab = await b.tileOf('far');
    return (await b.state())!.groups[tab.groupId]!.title;
  }).toBe('Near');
  await app.waitForTimeout(1_000); // for what the sync does
  expect(await windows()).toEqual(before);
  await expect(tilesIn(app, 'Near')).toHaveText(['far', 'near']);
});

test('with sync on, dragging a tile between two groups updates chrome.tabGroups', async ({ browser_: b, site }) => {
  await open(b, site, 'one', 'two', 'three', 'four');
  const app = await b.openApp();
  await group(b, app, 'Left', 1, ['one', 'two']);
  await group(b, app, 'Right', 2, ['three', 'four'], 'green');
  await expect.poll(() => groupsOfChrome(b)).toEqual({ Left: ['one', 'two'], Right: ['three', 'four'] });
  await dragTo(app, tile(app, 'one'), tile(app, 'four'), 0.5, 0.2);
  await expect.poll(() => groupsOfChrome(b)).toEqual({ Left: ['two'], Right: ['three', 'one', 'four'] });
  await expect(tilesIn(app, 'Right')).toHaveText(['three', 'one', 'four']);
});

test('a drag begun on an unselected tile ignores the selection; one begun on a selected tile takes all', async ({ browser_: b, site }) => {
  await open(b, site, 'one', 'two', 'three', 'four');
  const app = await b.openApp();
  await group(b, app, 'Left', 1, ['one', 'two', 'three']);
  await group(b, app, 'Right', 2, ['four']);
  await tile(app, 'three').click({ modifiers: ['Control'] });
  await tile(app, 'one').click({ modifiers: ['Control'] });
  await dragTo(app, tile(app, 'two'), tile(app, 'four'), 0.5, 0.9);
  await expect(tilesIn(app, 'Right')).toHaveText(['four', 'two']);
  await expect(tilesIn(app, 'Left')).toHaveText(['one', 'three']);
  await expect(app.locator('.tile[data-selected]')).toHaveText(['one', 'three']);
  await drag(app, tile(app, 'three'), tile(app, 'four'), 0.5, 0.2);
  await expect(app.locator('.drag-count')).toHaveText('2');
  await app.mouse.up();
  await expect(tilesIn(app, 'Right')).toHaveText(['one', 'three', 'four', 'two']);

  // The whole selection goes to the bar at the bottom; a collapsed group takes drops at its end.
  await dragTo(app, tile(app, 'one'), section(app, 'Left'), 0.5, 0.5);
  await expect(tilesIn(app, 'Left')).toHaveText(['one', 'three']);
  await section(app, 'Right').getByRole('button', { name: 'Collapse Right' }).click();
  await dragTo(app, tile(app, 'one'), section(app, 'Right').locator('.panel-header'), 0.5, 0.5);
  await expect(section(app, 'Left').getByText('This group is empty.')).toBeVisible();
  await app.waitForTimeout(100); // dnd-kit swallows clicks for 50 ms after a drag
  await section(app, 'Right').getByRole('button', { name: 'Expand Right' }).click();
  await expect(tilesIn(app, 'Right')).toHaveText(['four', 'two', 'one', 'three']);
  await tile(app, 'two').click({ modifiers: ['Control'] });
  await tile(app, 'one').click({ modifiers: ['Control'] });
  await drag(app, tile(app, 'one'), tile(app, 'four'));
  await app.mouse.move(...await point(app.getByTestId('inactive-zone'), 0.5, 0.5), { steps: 5 });
  await app.mouse.up();
  await expect(tilesIn(app, 'Right')).toHaveText(['four', 'three']);
  await expect.poll(async () => Object.values((await b.state())!.tabs).filter((t) => t.status === 'inactive').map((t) => t.title).sort()).toEqual(['one', 'two']);
});

test('groups are moved by their header, also where columns fold', async ({ browser_: b }) => {
  const app = await b.openApp();
  const ids = { A: await group(b, app, 'A', 0, []), B: await group(b, app, 'B', 1, []), C: await group(b, app, 'C', 2, []) };
  const main = (await b.state())!.activeWorkspaceId;
  const stored = async () => (await b.state())!.workspaces[main]!.boards.tabs
    .map((c) => c.map((p) => Object.entries(ids).find(([, id]) => id === p.id)?.[0] ?? 'U').join(''));
  expect(await stored()).toEqual(['UA', 'B', 'C', '']);
  const title = (name: string) => section(app, name).locator('.panel-title');
  await dragTo(app, title('A'), section(app, 'B'), 0.5, 0.1);
  await expect.poll(stored).toEqual(['U', 'AB', 'C', '']);
  await expect(app.locator('[data-column="1"] h2')).toHaveText(['A', 'B']);
  await app.setViewportSize({ width: 560, height: 800 }); // two columns: U C | A B
  await expect(app.locator('[data-column="0"] h2')).toHaveText(['Ungrouped', 'C']);
  await dragTo(app, title('B'), section(app, 'C'), 0.5, 0.95);
  await expect.poll(stored).toEqual(['U', 'A', 'CB', '']);
  await dragTo(app, title('A'), section(app, 'C'), 0.5, 0.1); // after Ungrouped, in its column
  await expect.poll(stored).toEqual(['UA', '', 'CB', '']);
  await dragTo(app, title('C'), section(app, 'A'), 0.5, 0.9); // where it is
  await app.waitForTimeout(300);
  expect(await stored()).toEqual(['UA', '', 'CB', '']);
});

test('the marquee selects tiles and no text, and scrolls; hovering a workspace takes the drag there', async ({ browser_: b, site }) => {
  const titles = Array.from({ length: 24 }, (_, i) => `page-${i}`);
  await open(b, site, ...titles);
  const app = await b.openApp();
  await app.setViewportSize({ width: 1100, height: 480 });
  await group(b, app, 'Left', 1, titles.slice(0, 2));
  const main = (await b.state())!.activeWorkspaceId;
  await dispatch(app, { type: 'createWorkspace', name: 'Side' });
  await dispatch(app, { type: 'selectWorkspace', id: main });
  const left = (await section(app, 'Left').boundingBox())!;
  await app.mouse.move(left.x + left.width + 5, left.y + left.height + 60);
  await app.mouse.down();
  await app.mouse.move(left.x + 20, left.y + 50, { steps: 6 });
  await expect(app.locator('.marquee')).toBeVisible();
  await expect(app.locator('.tile[data-selected]')).toHaveText(['page-0', 'page-1']);
  expect(await app.evaluate(() => getSelection()!.toString())).toBe('');
  await app.mouse.up();
  await expect(app.locator('.marquee')).toHaveCount(0);
  await app.mouse.click(left.x + 20, left.y + left.height + 100);
  await expect(app.locator('.tile[data-selected]')).toHaveCount(0);

  await app.mouse.move(left.x + 20, left.y + left.height + 40);
  await app.mouse.down();
  await app.mouse.move(40, 475, { steps: 6 });
  await expect(tile(app, 'page-23')).toBeInViewport();
  await expect(app.locator('.tile[data-selected]').last()).toContainText('page-23');
  await app.mouse.up();
  await app.keyboard.press('Escape');
  await expect(app.locator('.tile[data-selected]')).toHaveCount(0);

  await app.evaluate(() => scrollTo(0, 0));
  await drag(app, tile(app, 'page-0'), app.getByRole('button', { name: 'Side' }));
  await expect(app.getByRole('button', { name: 'Side' })).toHaveAttribute('aria-current', 'true');
  await expect(app.getByTestId('drag-card')).toHaveText('page-0');
  await app.mouse.move(...await point(app.locator('[data-column="2"]'), 0.5, 0.5), { steps: 5 });
  await app.mouse.up();
  await expect(app.locator('[data-column="2"] button[data-tab-id]')).toHaveText(['page-0']);
});

test('the page scrolls along with a drag, by keyboard and near its edge', async ({ browser_: b, site }) => {
  const titles = Array.from({ length: 24 }, (_, i) => `p${String(i).padStart(2, '0')}`);
  await open(b, site, ...titles);
  const app = await b.openApp();
  await app.setViewportSize({ width: 1100, height: 480 });
  await group(b, app, 'Long', 0, titles);
  const order = async () => tilesIn(app, 'Long').allTextContents();
  await tile(app, 'p00').focus();
  await app.keyboard.press('Space');
  for (let i = 0; i < 22; i++) await app.keyboard.press('ArrowDown');
  await expect(app.locator('.drop-mark')).toBeInViewport({ ratio: 1 });
  await expect(app.locator('[id^="DndLiveRegion"]')).toHaveText('Place 24 in Long.');
  await app.keyboard.press('Space');
  await expect.poll(async () => (await order()).indexOf('p00')).toBe(22);
  await app.evaluate(() => scrollTo(0, 0));
  await app.mouse.move(...await point(tile(app, 'p01'), 0.4, 0.5));
  await app.mouse.down();
  await app.mouse.move(200, 410, { steps: 8 });
  // To the very end, where the last tile is clear of the Inactive bar.
  await expect.poll(() => app.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 1)).toBe(true);
  await app.mouse.move(...await point(tile(app, 'p23'), 0.4, 0.8), { steps: 4 });
  await app.mouse.up();
  await expect.poll(async () => (await order()).at(-1)).toBe('p01');
});

test('the drag card stays inside the window', async ({ browser_: b, site }) => {
  await open(b, site, 'a-page-with-a-title-that-is-longer-than-most-others-are');
  const app = await b.openApp();
  const { width, height } = app.viewportSize()!;
  await drag(app, tile(app, 'a-page'), app.locator('[data-column="1"]'));
  for (const [x, y] of [[width - 2, height - 2], [width - 2, 300], [300, height - 2], [2, 2]] as const) {
    await app.mouse.move(x, y, { steps: 4 });
    await expect.poll(async () => {
      const box = (await app.getByTestId('drag-card').boundingBox())!;
      return box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height;
    }, { message: `${x},${y}` }).toBe(true);
  }
  await app.keyboard.press('Escape');
  await app.mouse.up();
  await app.setViewportSize({ width: 280, height: 700 }); // the only column ends at the edge
  await expect(app.locator('[data-column]')).toHaveCount(1); // a resize that comes later would cancel the drag
  await tile(app, 'a-page').focus();
  await app.keyboard.press('Space');
  await app.keyboard.press('ArrowDown');
  await app.waitForTimeout(400); // the way there
  const box = (await app.getByTestId('drag-card').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(280);
  await app.keyboard.press('Escape');
});

test('400 tiles in one group: a mouse drag, and a keyboard drag whose arrow keys take less than 200 ms', async ({ browser_: b }) => {
  const app = await b.openApp();
  const state = (await b.state())!;
  const { ungroupedId } = state.workspaces[state.activeWorkspaceId]!;
  const name = (i: number) => `t${String(i).padStart(3, '0')}`;
  for (let i = 0; i < 400; i++) { // sleeping, without a real tab
    state.tabs[name(i)] = {
      id: name(i), groupId: ungroupedId, url: `https://${name(i)}.example.com/`, title: name(i), status: 'ghost', active: false, pinned: false,
      audible: false, dirty: false, neverSleep: false, lastActiveAt: Date.now(),
    };
    state.groups[ungroupedId]!.tabIds.push(name(i));
  }
  await dispatch(app, { type: 'replaceState', state });
  await expect(app.locator('button[data-tab-id]')).toHaveCount(400);
  const order = async () => (await b.state())!.groups[ungroupedId]!.tabIds;

  await app.mouse.move(...await point(tile(app, 't001'), 0.4, 0.5));
  await app.mouse.down();
  await app.mouse.move(...await point(tile(app, 't015'), 0.5, 0.5), { steps: 60 });
  await expect(app.locator('.drop-mark')).toBeVisible();
  await app.mouse.wheel(0, 100_000);
  await expect.poll(() => app.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 1)).toBe(true);
  await app.mouse.move(...await point(tile(app, 't399'), 0.5, 0.8), { steps: 10 });
  await app.mouse.up();
  await expect.poll(async () => (await order()).slice(-2)).toEqual(['t399', 't001']);
  expect((await order()).length).toBe(400);

  await tile(app, 't000').focus();
  await app.keyboard.press('Space');
  await expect(app.getByTestId('drag-card')).toHaveText('t000');
  await app.evaluate(() => {
    const times: number[] = [];
    Object.assign(window, { times });
    // From the press until the frame after the one it changed.
    window.addEventListener('keydown', (e) => requestAnimationFrame(() => requestAnimationFrame(() => times.push(performance.now() - e.timeStamp))), true);
  });
  const times = () => app.evaluate(() => (window as unknown as { times: number[] }).times);
  for (let i = 1; i <= 5; i++) {
    await app.keyboard.press('ArrowDown');
    await expect.poll(async () => (await times()).length).toBe(i);
  }
  for (const time of await times()) expect(time).toBeLessThan(200);
  await app.keyboard.press('Space');
  await expect.poll(async () => (await order()).slice(0, 7)).toEqual(['t002', 't003', 't004', 't005', 't006', 't000', 't007']);
  expect((await order()).length).toBe(400);
  await expect(tile(app, 't000')).toBeFocused();
});
