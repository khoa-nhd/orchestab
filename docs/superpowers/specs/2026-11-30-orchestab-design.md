# Orchestab: Design Spec

Agreed with the product owner on 2026-11-30. Replaces Chrome's overflowing vertical tab strip with a clean, premium start page for switching, arranging and parking tabs.

## 1. Product

- One codebase, two builds:
  - **Extension** (Manifest V3, "Load unpacked", distributed free as a zip, no Web Store): full features, UI bundled, works offline.
  - **Web**: open a link and use it, nothing to install. Switches back to a tab where the site allows it, otherwise opens the link. Invites the visitor to install the extension.
- No account and no backend. Data stays in the browser; export/import as JSON. The two builds have separate data and exchange it by file.
- Desktop Chrome only. UI language: English only. Runs locally first; hosting is decided later.
- Name: **Orchestab** (trademark not checked).

## 2. Workspaces, groups, tabs

- Workspace → Group → Tab. Switching workspace only changes what is displayed; it closes nothing.
- All tabs of all normal windows are shown; incognito is excluded. Orchestab's own pages and empty New Tab pages are not shown. Tiles from another window carry a small marker.
- First run imports every open tab and tab group into workspace "Main", keeping group names and colors; loose tabs go to "Ungrouped".
- Every workspace has one Ungrouped area, which cannot be deleted.
- A tab opened from a link joins its opener's group; any other new tab goes to Ungrouped of the active workspace.
- Each group has a + control that opens a URL or a search inside that group. New groups come from a button or from dropping tabs on empty space.
- Clicking a tile switches to that tab, focusing its window.
- Closing a tab removes its tile; undoable and listed in "Recently closed".
- Deleting a group or workspace that has tabs asks **Dissolve** (tabs go to Ungrouped, or to another workspace's Ungrouped) or **Close** (tabs are closed). Both are undoable. The last workspace cannot be deleted.

### Sync with Chrome tab groups

- Two-way, on by default, can be switched off: name, color, tab membership, order.
- A Chrome group cannot span windows. An app group with tabs in several windows gets one Chrome group per window with the same name and color. Tabs never jump windows.
- Chrome groups of non-selected workspaces collapse.
- Closed saved groups cannot be read. Chrome has exactly 9 group colors.

## 3. Saving RAM

- **Sleep** = `chrome.tabs.discard`; the tab stays in the strip and reloads on click. Automatic after **30 minutes** without use; also manual.
- **Inactive** = the tab is closed and its tile moves to the Inactive drawer at the bottom of the workspace. Automatic after **7 days**; also manual for a tab, group or workspace. Each entry remembers its group.
- Both delays are editable and both automations can be switched off independently.
- Never auto-slept and never auto-moved to Inactive: audible tabs, tabs pinned in Chrome, tabs/groups/domains the user exempts, pages with unsaved text (best effort; needs access to all sites; only a yes/no flag is stored, never the text).
- After a computer/browser restart: tabs Chrome restores are put to sleep except the visible one in each window. If Chrome does not restore them, they remain on the page as sleeping tiles with no real tab, and open on click.

## 4. Frequent

- Per workspace. **Always starts closed.** A button (and shortcut) opens it; it slides down from the top, shows all its content, pushes the tab area down, and the whole page scrolls as one. No inner scrolling.
- start.me-style: link widgets in columns, links and widgets draggable; a click always opens a new tab.
- Imports Chrome bookmarks from the exported HTML file.
- Note and to-do widgets can live in Frequent or in the tab area and be dragged between them.

## 5. Interface

- Linear/Raycast feel: premium, productive, fine borders, crisp type, fast motion. System/light/dark theme, accent color, color or image wallpaper, clock.
- Self-packing columns (2–6). Every panel is draggable and collapsible; one button collapses or expands all.
- Each panel chooses its view: list, icon grid, text only, icon only; sizes S, M, L.
- Drag and drop: tabs between groups and workspaces; to empty space to create a group; multi-select (Ctrl/Shift click, marquee); into Frequent (pins the link, keeps the tab) and into Inactive.
- Ctrl+K palette: open tabs, Inactive, Frequent, commands; otherwise Google search or open the address.
- Getting back: Alt+Q, the toolbar icon, Ctrl+T, and a pinned app tab per window (on by default, can be switched off).
- Ctrl+T shows the app. Clicking an open tab switches to it and closes the temporary tab; opening a link uses the temporary tab. Typing in the address bar works as usual. Can be switched off.

## 6. Known limits

- Chrome's own tab strip cannot be hidden.
- On the web build, sites that send Cross-Origin-Opener-Policy (YouTube, Google, ChatGPT, Facebook, X, Discord) cannot be switched back to; a new tab opens.
- Sleeping a restored tab happens just after Chrome restores it, so a few may load for a moment.
- Alt+Q can clash with other software; it is changed at `chrome://extensions/shortcuts`.
