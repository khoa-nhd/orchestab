# Orchestab: Search Bar, History, Wallpaper Controls, No Web Build

Agreed with the product owner on 2026-12-02. Builds on `2026-11-30-orchestab-design.md`; where the two disagree, this one wins.

## Why

- The web build costs work on every feature (a fallback for each, extra tests, COOP and opener caveats) and the owner does not use it. Only the extension stays.
- The owner wants the start page to feel like Chrome's own new tab: a big search field that suggests from open tabs, history and Google, with Chrome-style inline completion. Ctrl+K stays, because the owner likes its centred panel; it gains the same suggestions.
- The wallpaper is hard to see. It is not blurred: a fixed veil covers it (`--wallpaper-dim`: 72% dark, 80% light) and panels are 94% opaque (`--panel-opacity`). Both become adjustable.

## Goals

1. Remove the web build completely.
2. A large search field centred on the start page, under the top bar, above the board.
3. One suggestion engine shared by that field and the Ctrl+K panel: same results, same order, same row look.
4. Suggestions from open tabs, Chrome history (pages and past Google searches), Google's suggestion service, plus what the palette already finds (Frequent links, Inactive, commands).
5. Inline completion like Chrome's omnibox.
6. Two sliders for the wallpaper.

## Non-goals

- No custom search engine choice; search stays Google.
- No bookmark source (Chrome bookmarks). Frequent already holds imported ones.
- No hosted demo page. The demo data mode stays only for development and tests.
- No change to Chrome's own new tab focus: after Ctrl+T, Chrome puts the caret in its address bar and a page cannot take it. The field is not auto-focused on Ctrl+T.

## Anti-goals (a failure even if it works)

- Typed text lost, or the marked row jumping under the cursor/arrow keys when late results arrive.
- Old saved data or old backups refused as corrupt because the settings gained fields.
- The page feeling slower: typing must never wait on history or Google.
- The two search surfaces drifting apart in results or ranking.

## Part 1: remove the web build

Delete: `src/host/WebHost.ts`, `src/ui/InstallBanner.tsx` (+ `install.css`), `tests/unit/webHost.test.ts`, `tests/ui/installBanner.test.tsx`, `tests/e2e/web.spec.ts`, `.github/workflows/pages.yml`, the `build:web` script, the web-only parts of `scripts/package.mjs` (copying the zip into `dist/web`), the `__TARGET__` web branch and the `withoutManifest` plugin in `vite.config.ts`, and every web-only branch in the UI (things hidden or worded differently on the web, e.g. autopilot settings, About's Alt+Q line).

Keep: `DemoHost` and `npm run dev` with `?demo` (development only, never shipped), `tests/ui/fakeHost.ts`.

`createHost` in `main.tsx`: DemoHost in dev with `?demo`, otherwise ExtensionHost. With neither (plain `npm run dev` without `?demo`, outside the extension) show the demo, so the dev server always renders something.

README: drop the "Web version", "Moving data between the two builds" (keep backup export/import text, reworded for moving between computers/folders) and the web lines in Known limits and Verified; drop the live-site link. The GitHub Pages site is switched off on GitHub as a last step, with the owner's go-ahead at that time (it is an outward action). Releases stay the way to get the zip.

## Part 2: suggestion engine

### Sources

| Source | How | When |
|---|---|---|
| App state (tabs, Inactive, Frequent links, commands) | existing `search()` in `src/core/search.ts` | synchronously, every keystroke |
| Chrome history: pages | `chrome.history.search({ text, maxResults: 100, startTime: 0 })` | after typing pauses ~100 ms |
| Chrome history: past Google searches | from history items whose URL is a Google search (`google.<tld>/search?q=`), the `q` taken out, de-duplicated, most recent first | same call as pages |
| Google suggestions | `GET https://suggestqueries.google.com/complete/search?client=chrome&q=<query>`; JSON `[query, [suggestions], …]` | after ~100 ms, only when the setting is on and the query is not empty |

- New permission: `history`. Google's service needs no new permission (`<all_urls>` is already granted); check the extension page CSP allows the request and add `connect-src` for that host if needed.
- Asynchronous sources live behind a new optional `Host` method, e.g. `suggest(query, signal): Promise<{ pages, searches, google }>`. ExtensionHost implements it from the app page directly (no service worker round trip). DemoHost and fakeHost return canned or empty data so tests and dev work offline.
- A newer keystroke aborts older requests (`AbortController`); late answers for old queries are dropped. A failed or slow Google request just leaves that section out; no error shown.
- Ranking and merging is a pure function in `src/core` (testable without Chrome), taking the app-state results plus the async lists.

### Order of results (non-empty query)

1. **Open tabs** (status open/asleep/ghost) that match **strongly**: the query is a prefix of the title or of the address (with and without `www.`), or every word starts a word in the title. At most 3. Labelled "Switch to this tab".
2. **"<query> – Google Search"** (or "Open <address>" when the query is an address).
3. **Google suggestions**, at most 4 (none equal to the query itself).
4. **Past searches** from history matching the query, at most 3, shown with a clock icon; selecting one searches Google for it.
5. **History pages**, at most 5, ranked by match quality, then visit count, then recency. A page already listed as an open tab or a Frequent link is not repeated.
6. **The rest** as today's `search()` gives it: weaker tab matches, Frequent links, Inactive, commands.

Duplicates: URLs are compared after normalising (scheme, `www.`, trailing slash and `#hash` ignored). A history page whose URL equals an open tab's or a Frequent link's is dropped; the tab or link row stays where its own section puts it (a tab or link carries more: workspace, group, switch). Among Google suggestions and past searches, the same text appears once, in the higher section. Empty query: today's behaviour (recent tabs, commands); no history or Google.

### Inline completion

- As the user types (not on Backspace/Delete, not while an input method composes), take the first result that has an address — an open tab from section 1, else a history page — whose address with the scheme and `www.` removed starts with the typed text (case-insensitive). Fill the rest into the field, selected, styled with the accent as selection colour.
- A completion may also appear when the late history results arrive, but only if the field still holds exactly the text typed for that query, the caret is at its end, and the last key was not Backspace/Delete. It never changes text the user typed. Enter pressed before history arrives runs the marked row as it is then.
- Backspace/Delete removes the completion only. Typing a matching character keeps it (shrinks the selection); a non-matching one replaces it.
- Enter with a completion: the completed row runs (switch to that open tab, or open the history page). Without a completion: the marked row runs; the marked row starts on the "Google Search" row unless section 1 has a tab, in which case it starts there.
- Arrow keys move the mark; moving off the completed row removes the completion from the field.

### The marked row and late results

Results arrive in two waves (app state now, history and Google ~100–300 ms later). The marked row is kept by id across waves; while the user has not moved the mark, it stays on the default (rule above). Late rows are inserted without moving the row under the pointer.

## Part 3: the start-page field

- A large field centred under the top bar, above the board, within the page's normal scroll (it scrolls away with the page; Frequent still slides down under the top bar and pushes it). Width about `min(640px, 100% - gutters)`, height about 48px, rounded, Google "G"-style search icon on the left, placeholder "Search Google or type a URL".
- Its own dropdown directly below it, overlaying the board, at most 8 rows, same row component as the palette.
- `/` (outside text fields) focuses it. Esc or clicking outside closes the dropdown and keeps the text; Esc again clears it.
- Ctrl+K while typing in the field opens the centred palette carrying the current text over.
- The existing "Search" button in the top bar stays and opens the palette.
- Opening a result follows today's rules: in a temporary Ctrl+T tab, a link opens in that tab; otherwise a new tab.

## Part 4: Ctrl+K palette

Unchanged look and keys. Uses the shared engine, so it gains the sections above (with its own larger limit) and inline completion. Placeholder becomes "Search tabs, history and the web".

## Part 5: wallpaper sliders

- Settings > Appearance: **Wallpaper dimming** 0–90%, shown only for a picture wallpaper (a plain colour needs no veil; the veil is no longer drawn over a colour). **Panel opacity** 40–100%, shown for a picture or a colour. Live preview while dragging.
- One value for both themes: dimming is the alpha of the theme's own veil colour (dark `rgb(11 12 15)`, light `rgb(247 247 248)`). Defaults: dimming 45%, panel opacity 85%, which is visibly lighter than 0.1.0 (72%/80% and 94%) for everyone, on purpose: the owner found the picture too hidden.
- Readability at low dimming: text that sits directly on the wallpaper (top bar items, clock, the search field's surroundings, the Inactive bar) keeps a background of its own (the top bar and drawer bar already use `--panel-opacity`), and the clock gets a soft text shadow. Text inside panels relies on the panel; very low panel opacity is the user's choice.

## Part 6: new settings and data safety

New settings: `googleSuggestions: boolean` (default on; in Settings with the note "Sends what you type to Google"), `wallpaperDim: number`, `panelOpacity: number`.

They must be optional with defaults in the schema (zod `.default()` or a fill step before validation), so state saved by 0.1.0 and 0.1.0 backups load unchanged, with the defaults applied. A test loads a real 0.1.0-shaped state and backup.

README "Permissions": add `history` and the request to Google's suggestion service (only when the setting is on, only the typed text). Remove the claim "Orchestab itself makes no network requests" and say what is sent instead.

## Version

Release as 0.2.0 (permissions changed). Chrome may show the new permission when the unpacked extension is reloaded.

## Left to the builder

- Exact component split (one `SearchSuggestions` hook + one result-row component is the expected shape).
- Debounce values, row limits within the stated maxima, visual details of the field within the existing Linear/Raycast style.
- Which Google TLDs count as "Google search" in history (at least `google.com` and `google.com.vn`).
