# Orchestab

A start page and tab manager for Chrome. It runs as a Chrome extension, and also as a plain web page with fewer powers.

## Web version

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
`orchestab-extension.zip` for download when that file sits beside the page.
