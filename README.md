# Orchestab

A start page and tab manager for Chrome. It replaces Chrome's overflowing vertical tab strip with a calm page for
switching, arranging and parking tabs.

Tabs live in workspaces and groups. Tabs you are not using can be put to sleep (they stay in the strip and reload when
you click them) or moved to Inactive (the tab is closed and its tile waits in a drawer). A Frequent area holds links,
notes and to-do lists. There is no account and no server: your data stays in the browser, and you can export it as a
JSON file.

It is a Chrome extension, installed by hand ("Load unpacked"); it is not in the Chrome Web Store. Download it from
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
2. Open `chrome://extensions` and press the **Reload** (circular arrow) button on the Orchestab card. Version 0.2.0
   asks for one new permission, `history`, so Chrome may show a prompt when you reload.

If you load the new version from a different folder, Chrome treats it as a different extension with empty data. In that
case use the backup route below.

## Moving data to another computer or folder

Two copies of the extension in different folders, or on different computers, keep separate data. They exchange it by
file: in the source, open **Settings > Backup** and choose **Export backup**; in the target, choose **Import backup**
and pick the file. A file that is not a valid backup is refused and your current data is left untouched.

Chrome bookmarks come in the same way from Chrome's exported bookmarks HTML file (the Import bookmarks button in Frequent).

## Permissions and why

- `tabs`: read the titles, addresses and state of open tabs to show them, and switch, move and close them.
- `tabGroups`: keep Orchestab's groups and Chrome's tab groups in step (name, color, members, order).
- `storage` and `unlimitedStorage`: keep your data on this computer, including a wallpaper picture, without a size cap.
- `alarms`: wake the background worker on a schedule to sleep idle tabs and move long-idle tabs to Inactive.
- `scripting`: put a small script into pages that were already open when the extension was installed or reloaded.
- `history`: read history to suggest pages and past searches as you type.
- `favicon`: show each site's icon from Chrome's own cache, without asking any outside service.
- Access to all sites (`<all_urls>`): only so a small script can tell whether a page holds unsaved text. It records a
  yes or no flag and nothing else; page text is never read, stored or sent.

With Google suggestions on (Settings > Chrome), what you type in the search field or the palette is sent to Google's
suggestion service, and nothing else leaves your computer. Turn the setting off and nothing is sent. There is no
analytics, no remote fonts and no third-party favicon service.

## Keyboard shortcuts

- **Alt+Q**: open Orchestab. Change it at `chrome://extensions/shortcuts` if it clashes with other software.
- **Ctrl+K**: command palette: open tabs, Inactive, Frequent, commands, pages from history, past searches and Google's
  suggestions (when on); otherwise a Google search or an address.
- **/** (outside text fields): focus the search field on the start page.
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
- After a restart or crash, or when Chrome brings back a closed window (Ctrl+Shift+T, or Chrome reopened while it kept running in the background), each tab is matched to its waiting tile by address, preferring a tile in a group of the same name, so tiles are not doubled. A new tab you open at the address of a waiting tile takes that tile too. If the page redirected and its address changed, it gets a new tile and the old one stays as a ghost; close the ghost.
- A window keeps one pinned Orchestab tab: a second pinned one is closed, the one you are on staying. App tabs that
  are not pinned are left alone.
- Never slept and never moved to Inactive by themselves: audible tabs, tabs pinned in Chrome, exempt tabs, groups and
  sites, and pages with unsaved text (best effort). Manual sleep and Inactive ignore exemptions, except that the active
  tab of a window cannot be slept.
- Never sleep tabs (marked on the tab, its group or its site) are also kept out of Chrome's Memory Saver, so Chrome
  does not discard them either. Energy Saver may still slow them down in the background, and a site that signs you
  out after a while still does.
- Incognito windows are not shown, and the extension does not run in them.

## Development

```
npm install
npx playwright install chromium    # once; with PLAYWRIGHT_BROWSERS_PATH=0 on a fresh clone (see below)
npm run dev          # the page with hot reload, showing demo data
npm run typecheck
npm test             # unit tests (vitest)
npm run build:ext    # dist/extension
npm run e2e          # end-to-end tests in Playwright's Chromium; needs build:ext first
npm run package      # builds the extension, then release/orchestab-extension-<version>.zip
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

- [ ] Search field: type the start of a site you visited; it completes in blue; Backspace removes the completion, and then Enter searches Google for what is typed; with no completion Enter always searches. A page whose address starts with the text is listed first, then "Switch to this tab", then the Google search.
- [ ] Vietnamese Telex, with Unikey or EVKey and again with Windows' built-in Vietnamese Telex: in the search field type
  "vie" where a visited site completes it, then "e". The field shows "viê".
- [ ] Google suggestions in Vietnamese: type "việt" in the search field. The suggestions show proper Vietnamese text.
- [ ] Wallpaper sliders: with a picture wallpaper, drag Wallpaper dimming and Panel opacity in Settings. The picture and
  the panels change smoothly while you drag, and nothing jumps back.
- [ ] Alt+Q: press it from any page. Orchestab opens, or switches to the tab it is already in.
- [ ] Toolbar icon: click it. Same result as Alt+Q.
- [ ] Ctrl+T with typing: press Ctrl+T, then type a word in the address bar and press Enter. You get a search or page
  as usual, not Orchestab. Press Ctrl+T and click a tile: that tab opens and the temporary tab closes.
- [ ] New Tab override off: switch off "Open Orchestab in new tabs" in Settings, press Ctrl+T. Chrome's own new tab page appears.
- [ ] Pinned app tab per window: open a second window. Each window has a pinned Orchestab tab. Switch the setting off
  and open a third window: it gets no Orchestab tab, and the pinned tabs already open stay until you close them.
- [ ] Restart with "Continue where you left off" on: open several sites, quit Chrome fully, start it. The tabs come back
  asleep except the visible one in each window, and the Orchestab tab is not blocked.
- [ ] One pinned tab: with "Continue where you left off" on, quit Chrome and start it, then leave it for a long while
  and come back. Each window has exactly one pinned Orchestab tab and no tile is shown twice.
- [ ] Closed window comes back: with two windows and some grouped tabs in one, close that window, then press
  Ctrl+Shift+T. Its tiles turn back into open tabs in their groups; no group shows a tab twice. The same holds when
  Chrome kept running in the background after its last window closed and is opened again.
- [ ] Restart with "Continue where you left off" off: quit and start. Tiles remain on the page as sleeping tiles with no
  real tab; clicking one opens it.
- [ ] Group sync with two windows: make a group in window A, drag a tab of window B into it on the page. Each window
  shows a Chrome group with the same name and color. Rename it in Chrome and the page follows.
- [ ] A playing YouTube tab is not slept: set the sleep delay to 1 minute, play a video in a background tab. After a
  few minutes it is still playing; a silent tab beside it is asleep.
- [ ] Unsaved text is not slept: type into a text box on a page without submitting, leave it in the background past
  the delay. It stays awake.
- [ ] Never sleep reaches Chrome: turn on Memory Saver (Settings > Performance), mark a background tab Never sleep and
  open `chrome://discards`. Its "Auto Discardable" box is unticked; turn Never sleep off and it is ticked again.
- [ ] Scrollbar padding: with enough tiles to scroll, the scrollbar does not touch the panels.
