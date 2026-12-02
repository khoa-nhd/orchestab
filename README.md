# Orchestab

A start page and tab manager for Chrome. It replaces Chrome's overflowing vertical tab strip with a calm page for
switching, arranging and parking tabs.

Tabs live in workspaces and groups. Tabs you are not using can be put to sleep (they stay in the strip and reload when
you click them) or moved to Inactive (the tab is closed and its tile waits in a drawer). A Frequent area holds links,
notes and to-do lists. There is no account and no server: your data stays in the browser, and you can export it as a
JSON file.

It comes in two builds from one codebase:

- The **extension** has every feature. It is installed by hand ("Load unpacked"); it is not in the Chrome Web Store.
- The **web version** is a plain page with fewer powers. See "Web version" below.

Try the web version at <https://khoa-nhd.github.io/orchestab/>. Download the extension from
[Releases](https://github.com/khoa-nhd/orchestab/releases/latest).

Orchestab is for desktop Chrome 140 or newer. The interface is in English only.

## Install the extension

1. Get `orchestab-extension-<version>.zip` from [Releases](https://github.com/khoa-nhd/orchestab/releases/latest), or
   build it with `npm run package`, which puts it in `release/`.
2. Unzip it into a folder you will keep, for example `Documents\Orchestab`. Chrome reads the extension from that folder
   every time it starts, so do not delete or move it afterwards.
3. Open `chrome://extensions` and turn on **Developer mode** (top right).
4. Press **Load unpacked** and choose the folder that holds `manifest.json`.
5. Pin the icon: the puzzle-piece menu, then the pin next to Orchestab.

On first run Orchestab imports every open tab and tab group into a workspace called "Main", keeping group names and
colors. Loose tabs go to "Ungrouped".

Ways back to the app: **Alt+Q**, the toolbar icon, Ctrl+T (when the New Tab override is on) and a pinned app tab in
each window (on by default).

## Update without losing data

Your data is kept by Chrome under the extension's id, and for an unpacked extension that id comes from the folder's
path. So **keep the same folder**:

1. Delete the old files in the folder (keep the folder itself), then copy in the new ones from the zip. Files that stay from an
   older version can break the new one.
2. Open `chrome://extensions` and press the **Reload** (circular arrow) button on the Orchestab card.

If you load the new version from a different folder, Chrome treats it as a different extension with empty data. In that
case use the backup route below.

## Web version

The published copy is at <https://khoa-nhd.github.io/orchestab/>. Every push to `main` rebuilds it through
`.github/workflows/pages.yml`, which runs the type check and unit tests first, then `npm run package`, and publishes
`dist/web` with the extension zip beside it. To host it elsewhere, run `npm run package` and upload `dist/web` as static
files to any host (Netlify, Vercel, Cloudflare Pages, your own server).

`npm run build:web` puts the web version in `dist/web`. It uses relative paths, so the folder works from any server
and any path on it. It holds no extension code.

What it does:

- Everything lives in this browser, for this site: the state in `localStorage` (key `orchestab.state`), the wallpaper
  picture in IndexedDB. Nothing is sent anywhere.
- Workspaces, groups, Frequent, widgets, Inactive (moved by hand), undo, settings, backup and bookmark import all work.
- A tile opens its site in a window named after the tile. Clicking the tile again brings that window back instead of
  opening another one.
- Only `http:` and `https:` addresses are opened. Others, such as `chrome://` or `file://` addresses from an
  extension backup, stay on the board but cannot be opened from the web version.
- With several pages of the web version open, each follows the others' changes. Two pages that change something at
  the same moment: the last change wins.
- When the browser's storage is full, a notice says so. Changes stay in the page until there is room again; meanwhile
  changes made in other pages do not replace them, and the next save writes them over those.
- When the saved data cannot be read, a copy of it is kept and Orchestab starts fresh. When there is no room for that
  copy, the saved data is left untouched and nothing is saved over it, until you make room or clear it yourself.

What it cannot do, as a web page:

- See your tabs. A tile stays until you close it or move it, even after you have closed its window.
- Put tabs to sleep, move tabs to Inactive by itself, or keep Chrome's tab groups in step.
- Close a window it did not open in its current life: after a reload, closing a tile leaves its window open.
- Find a window again when the site sends `Cross-Origin-Opener-Policy`: such a site opens in a new window each time.
- Keep the opened sites away from it. **Any site loaded in a window that Orchestab opened can replace the Orchestab
  tab with a page of its own choosing**, for example a lookalike that asks you to sign in. Before typing anything into
  what looks like Orchestab, check the address bar. Chrome finds a window by its name only while it stays linked to the
  page that opened it, so the link has to stay; cutting it was tried, and every click then opened another window. The
  extension does not have this risk: it switches tabs through Chrome, not through linked windows.
- Open windows when pop-ups are blocked. The page says "Allow pop-ups for this site"; Chrome also allows one window per
  click, so "Restore and open" on several tabs opens the first only until pop-ups are allowed.

A banner tells what the extension adds and how to install it; it can be dismissed. The install steps offer
`orchestab-extension.zip` for download when that file sits beside the page; `npm run package` puts it there.

## Moving data between the two builds

The two builds, and two copies of the extension in different folders, keep separate data. They exchange it by file:
in the source, open **Settings > Backup** and choose **Export backup**; in the target, choose **Import backup** and pick
the file. A file that is not a valid backup is refused and your current data is left untouched. Tiles with addresses
the web version cannot open (such as `chrome://`) come along but only open in the extension.

Chrome bookmarks come in the same way from Chrome's exported bookmarks HTML file (the Import bookmarks button in Frequent).

## Permissions and why

- `tabs`: read the titles, addresses and state of open tabs to show them, and switch, move and close them.
- `tabGroups`: keep Orchestab's groups and Chrome's tab groups in step (name, color, members, order).
- `storage` and `unlimitedStorage`: keep your data on this computer, including a wallpaper picture, without a size cap.
- `alarms`: wake the background worker on a schedule to sleep idle tabs and move long-idle tabs to Inactive.
- `scripting`: put a small script into pages that were already open when the extension was installed or reloaded.
- `favicon`: show each site's icon from Chrome's own cache, without asking any outside service.
- Access to all sites (`<all_urls>`): only so a small script can tell whether a page holds unsaved text. It records a
  yes or no flag and nothing else; page text is never read, stored or sent.

Orchestab itself makes no network requests: no analytics, no remote fonts, no third-party favicon service.

## Keyboard shortcuts

- **Alt+Q**: open Orchestab. Change it at `chrome://extensions/shortcuts` if it clashes with other software.
- **Ctrl+K**: command palette: open tabs, Inactive, Frequent, commands; otherwise a Google search or an address.
- **F** (outside text fields): open or close Frequent.
- **Ctrl+T**: shows Orchestab. Clicking an open tab switches to it and closes the temporary tab; opening a link uses the
  temporary tab. Typing in the address bar works as usual. Turn this off in Settings ("Open Orchestab in new tabs").

## Known limits

- Chrome's own tab strip cannot be hidden.
- A Chrome tab group cannot span windows. A group with tabs in several windows gets one Chrome group per window with
  the same name and color; tabs never jump windows.
- Chrome has exactly nine group colors, and saved groups that were closed cannot be read.
- Sync with Chrome groups covers order inside a group only; the order of panels and of Ungrouped stays in the app.
- Sleeping a restored tab happens just after Chrome restores it, so a few tabs may load for a moment.
- Never slept and never moved to Inactive by themselves: audible tabs, tabs pinned in Chrome, exempt tabs, groups and
  sites, and pages with unsaved text (best effort). Manual sleep and Inactive ignore exemptions, except that the active
  tab of a window cannot be slept.
- On the web version, sites that send Cross-Origin-Opener-Policy (YouTube, Google, ChatGPT, Facebook, X, Discord)
  cannot be switched back to; a new window opens. See "Web version" for the opener risk and the pop-up limit.
- Incognito windows are not shown, and the extension does not run in them.

## Development

```
npm install
npx playwright install chromium    # once; with PLAYWRIGHT_BROWSERS_PATH=0 on a fresh clone (see below)
npm run dev          # the web version with hot reload
npm run typecheck
npm test             # unit tests (vitest)
npm run build:web    # dist/web
npm run build:ext    # dist/extension
npm run e2e          # end-to-end tests in Playwright's Chromium; needs build:web and build:ext first
npm run package      # builds both, then release/orchestab-extension-<version>.zip and dist/web/orchestab-extension.zip
```

`npm run e2e` runs `scripts/e2e.mjs`, which sets `PLAYWRIGHT_BROWSERS_PATH=0` so Playwright looks for its browser
inside `node_modules`. On a fresh clone install it the same way:

```
PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium            # macOS and Linux
$env:PLAYWRIGHT_BROWSERS_PATH = 0; npx playwright install chromium    # Windows PowerShell
```

The tests start Chromium with temporary profiles; they never touch your own Chrome. To make a release, raise `version`
in `package.json` and in `public/manifest.json` (a test checks they are equal), then run `npm run package`.

## Verified

Automated: type check, unit tests, the end-to-end suite in Playwright's Chromium, and a release test. The release test builds the
package, unzips it into a temporary folder and loads it in Chromium with a new profile. It checks that the zip has
`manifest.json` at its root and the same version as `package.json`; that the service worker starts and reports the
right version with no `chrome.runtime.lastError`; that the app page renders; that the worker, the page and the
browser report no console errors, uncaught errors or page errors; and that Chrome's own log, which covers the start-up
before any listener can attach, holds no console output from the extension. It does not read the error list on
`chrome://extensions` itself.

Checked by hand in real Chrome: **not yet checked by a person.** Each line says what to do and what you should see.

- [ ] Alt+Q: press it from any page. Orchestab opens, or switches to the tab it is already in.
- [ ] Toolbar icon: click it. Same result as Alt+Q.
- [ ] Ctrl+T with typing: press Ctrl+T, then type a word in the address bar and press Enter. You get a search or page
  as usual, not Orchestab. Press Ctrl+T and click a tile: that tab opens and the temporary tab closes.
- [ ] New Tab override off: switch off "Open Orchestab in new tabs" in Settings, press Ctrl+T. Chrome's own new tab page appears.
- [ ] Pinned app tab per window: open a second window. Each window has a pinned Orchestab tab. Switch the setting off
  and open a third window: it gets no Orchestab tab, and the pinned tabs already open stay until you close them.
- [ ] Restart with "Continue where you left off" on: open several sites, quit Chrome fully, start it. The tabs come back
  asleep except the visible one in each window, and the Orchestab tab is not blocked.
- [ ] Restart with "Continue where you left off" off: quit and start. Tiles remain on the page as sleeping tiles with no
  real tab; clicking one opens it.
- [ ] Group sync with two windows: make a group in window A, drag a tab of window B into it on the page. Each window
  shows a Chrome group with the same name and color. Rename it in Chrome and the page follows.
- [ ] A playing YouTube tab is not slept: set the sleep delay to 1 minute, play a video in a background tab. After a
  few minutes it is still playing; a silent tab beside it is asleep.
- [ ] Unsaved text is not slept: type into a text box on a page without submitting, leave it in the background past
  the delay. It stays awake.
- [ ] Scrollbar padding: with enough tiles to scroll, the scrollbar does not touch the panels.
- [ ] Web version against YouTube and GitHub: open `dist/web` from a server, click a GitHub tile (it opens, and
  clicking it again brings its window back); click a YouTube tile (a new window each time, as the limits above say).
