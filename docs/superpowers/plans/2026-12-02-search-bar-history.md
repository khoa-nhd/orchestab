# Search Bar, History Suggestions, Wallpaper Sliders, No Web Build — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drop the web build; add a large start-page search field and give Ctrl+K the same suggestions (open tabs, Chrome history, past Google searches, Google suggestions) with Chrome-style inline completion; make the wallpaper veil and panel opacity adjustable.

**Architecture:** One pure ranking function in `src/core/suggest.ts` merges the existing synchronous `search()` results with asynchronous lists (history pages, past searches, Google suggestions) fetched through a new optional `Host.suggest()`. One UI hook (`useSearchBox`) owns query, results, marked row, keys and inline completion; both the Palette (centred dialog) and the new `SearchField` (start page, dropdown) render it with one shared `ResultRow`.

**Tech Stack:** React 19, TypeScript 7, Vite 8, Vitest 5 (unit: node; ui: jsdom + Testing Library), Playwright (e2e on `dist/extension`), zod 4, lucide-react, Chrome MV3 (`chrome.history`).

**Spec:** `docs/superpowers/specs/2026-12-02-search-bar-history-design.md`

## Global Constraints

- English UI copy only. Field placeholder: `Search Google or type a URL`. Palette placeholder: `Search tabs, history and the web`.
- Section caps (non-empty query): strong open tabs ≤ 3, Google suggestions ≤ 4, past searches ≤ 3, history pages ≤ 5. Start-page dropdown shows ≤ 8 rows; palette keeps its limit of 50.
- Remote lookups wait ~100 ms after the last keystroke; never for an empty query; Google only when `settings.googleSuggestions` is true.
- Google endpoint: `https://suggestqueries.google.com/complete/search?client=chrome&q=<encoded query>`; response JSON `[query, string[], …]`.
- History: `chrome.history.search({ text: query, maxResults: 100, startTime: 0 })`.
- New settings and defaults: `googleSuggestions: true`, `wallpaperDim: 45` (integer 0–90), `panelOpacity: 85` (integer 40–100).
- Version becomes `0.2.0` in `package.json` and `public/manifest.json`; manifest gains `"history"` in `permissions`.
- Only `http:`/`https:` addresses (existing `isAllowedUrl`) are ever shown or opened from history.
- Never read anything under `C:\Users\dangkhoa\.claude`. Use only your own scratch folders.
- Commit message trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Fast typing: an answer for an older query that arrives after a newer keystroke must never show (Task 6 test `drops late answers for older queries`).
2. Google unreachable, slow, or returning non-JSON: its section is simply absent, no toast, typing unaffected (Task 5 test `google failure leaves the section out`).
3. Vietnamese input methods (composition): no inline completion and no Enter run while composing (Task 6 test `no completion while composing`).
4. 0.1.0 saved state and 0.1.0 backups (without the three new settings) load with defaults instead of being treated as corrupt (Task 2 tests).
5. History entries for `chrome://`, `file://`, `javascript:` or extension pages never appear (Task 4 test `history keeps only allowed addresses`).

---

### Task 1: Remove the web build

**Files:**
- Delete: `src/host/WebHost.ts`, `src/ui/InstallBanner.tsx`, `src/ui/install.css`, `tests/unit/webHost.test.ts`, `tests/ui/installBanner.test.tsx`, `tests/e2e/web.spec.ts`, `.github/workflows/pages.yml`
- Modify: `src/host/Host.ts`, `src/host/ExtensionHost.ts`, `src/host/DemoHost.ts`, `src/ui/main.tsx`, `src/env.d.ts`, `vite.config.ts`, `package.json`, `scripts/package.mjs`, `src/ui/App.tsx`, `src/ui/useUi.tsx`, `src/ui/Board.tsx` (+ the `welcome` prop in `GroupPanel.tsx`), `src/ui/groupMenu.ts`, `src/ui/GroupPanel.tsx`, `src/ui/TabTile.tsx`, `src/ui/tileMenu.ts`, `src/ui/optimistic.ts`, `src/ui/Palette.tsx`, `src/ui/Settings.tsx`, `src/ui/settings/{About,ChromeSection,TabsMemory}.tsx`, `tests/ui/fakeHost.ts`, tests that pass `capabilities`, `tests/e2e/release.spec.ts`, `README.md`

**Interfaces:**
- Produces: `Host` without `capabilities` (every feature is always available). `search(state, query, limit)` loses its `can` parameter; the "Sleep all tabs" command is always offered when there is something to sleep.

- [ ] **Step 1:** Delete the files listed above. Remove `capabilities` from `Host`, `ExtensionHost`, `DemoHost`, `fakeHost` and `optimistic`, and remove every `capabilities.*` check, keeping the branch that the extension took (`true`). Remove the `welcome` panel text that showed only without live tabs, `installHelpOpen`/`setInstallHelpOpen` from `useUi`, `<InstallBanner/>`/`<Install/>` from `App`.
- [ ] **Step 2:** `main.tsx`: in dev, `?demo` → DemoHost; otherwise ExtensionHost when `chrome.runtime?.id` exists; otherwise DemoHost (so the dev server always renders). Remove `__TARGET__` from `env.d.ts`, `vite.config.ts` (`define` and the `withoutManifest` plugin) and `main.tsx`. Remove the `build:web` script. `scripts/package.mjs`: build only the extension, drop the copy into `dist/web`, update its header comment.
- [ ] **Step 3:** `release.spec.ts`: drop the web-zip assertion and rename the test to `the zip has manifest.json at its root and the manifest version equals the package version`.
- [ ] **Step 4:** README: remove the live-site link, "Web version", the web lines in "Known limits" and "Verified" (incl. the last checklist line), and rename "Moving data between the two builds" to "Moving data to another computer or folder" (export/import text kept). Development block: drop `build:web`; note `npm run dev` shows demo data.
- [ ] **Step 5:** Run `npm run typecheck`, `npm test`, `npm run build:ext`, `npm run e2e`. Expected: all pass; `grep -rn "WebHost\|InstallBanner\|__TARGET__\|capabilities\|build:web\|dist/web" src tests scripts vite.config.ts package.json` prints nothing.
- [ ] **Step 6:** Commit `refactor: drop the web build; only the extension remains`.

### Task 2: New settings with defaults for old data

**Files:**
- Modify: `src/core/types.ts` (`Settings`), `src/core/schema.ts`, `src/core/defaults.ts`, `src/extension/engine.ts:261-270`, `src/host/ExtensionHost.ts` (both places it reads `state`)
- Test: `tests/unit/schema.test.ts` (or the existing settings/backup unit test file), `tests/unit/engine.test.ts` (existing engine test file)

**Interfaces:**
- Produces: `Settings.googleSuggestions: boolean`, `Settings.wallpaperDim: number`, `Settings.panelOpacity: number`; `SETTING_DEFAULTS` (the three defaults) and `fillSettings(raw: unknown): void` exported from `src/core/schema.ts` — mutates a raw stored state (`{ settings: {...} }`) or backup (`{ state: { settings } }`), adding each missing key with its default; leaves present keys alone.

- [ ] **Step 1: Failing tests**

```ts
it('a 0.1.0 backup without the new settings imports with their defaults', () => {
  const old = JSON.parse(serializeBackup(state));
  delete old.state.settings.googleSuggestions; delete old.state.settings.wallpaperDim; delete old.state.settings.panelOpacity;
  const parsed = parseBackup(JSON.stringify(old));
  expect(parsed.ok && parsed.backup.state.settings).toMatchObject({ googleSuggestions: true, wallpaperDim: 45, panelOpacity: 85 });
});
it('out-of-range dim and opacity are refused by updateSettings', () => {
  expect(updateSettings(s, { type: 'updateSettings', patch: { wallpaperDim: 95 } })).toBe(false);
  expect(updateSettings(s, { type: 'updateSettings', patch: { panelOpacity: 39 } })).toBe(false);
  expect(updateSettings(s, { type: 'updateSettings', patch: { panelOpacity: 60 } })).toBe(true);
});
```
Engine test: `loads a stored 0.1.0 state without the new settings, keeps it (not "couldn't be read"), and fills the defaults` — store a state with the three keys deleted, start the engine, expect no corruption notice and `state.settings.wallpaperDim === 45`.

- [ ] **Step 2:** Run `npx vitest run tests/unit` → the new tests FAIL.
- [ ] **Step 3:** Add the fields: schema `googleSuggestions: z.boolean()`, `wallpaperDim: z.number().int().min(0).max(90)`, `panelOpacity: z.number().int().min(40).max(100)`; defaults in `createInitialState`; `fillSettings` called first in `parseBackup`, in the engine before it validates the stored state, and in `ExtensionHost` before `appStateSchema.safeParse` / using a state from `storage.onChanged`.
- [ ] **Step 4:** Run `npm run typecheck && npm test` → PASS.
- [ ] **Step 5:** Commit `feat: settings for Google suggestions, wallpaper dimming and panel opacity; old data gets the defaults`.

### Task 3: Wallpaper sliders

**Files:**
- Modify: `src/ui/settings/fields.tsx`, `src/ui/settings/Appearance.tsx`, `src/ui/Wallpaper.tsx`, `src/ui/wallpaper.css`, `src/ui/theme.css:22-23`, `src/ui/shell.css` (`.clock`)
- Test: `tests/ui/settings.test.tsx`

**Interfaces:**
- Consumes: Task 2 settings.
- Produces: `RangeField({ label, value, min, max, unit, onChange })` in `fields.tsx` — an `<input type="range">` labelled `label`, showing `value + unit`, calling `onChange` while dragging.

- [ ] **Step 1: Failing tests** (`tests/ui/settings.test.tsx`):
  - `picture wallpaper shows "Wallpaper dimming" and "Panel opacity"; dragging dimming to 20 dispatches updateSettings { wallpaperDim: 20 }`.
  - `colour wallpaper shows only "Panel opacity"`; `no wallpaper shows neither`.
  - `the root carries --wallpaper-alpha: 0.45 and --panel-opacity: 85% from the settings` (read `document.documentElement.style`).
- [ ] **Step 2:** Run `npx vitest run tests/ui/settings.test.tsx` → FAIL.
- [ ] **Step 3:** `Wallpaper.tsx` sets `--wallpaper-alpha` (`wallpaperDim / 100`) and `--panel-opacity` (`${panelOpacity}%`) on `document.documentElement` while a wallpaper is shown (removes them otherwise). `theme.css`: `--wallpaper-dim: light-dark(rgb(247 247 248 / var(--wallpaper-alpha, .45)), rgb(11 12 15 / var(--wallpaper-alpha, .45)))`, `--panel-opacity: 85%`. `wallpaper.css`: the veil (`::after`) only for `[data-kind='image']`. `.clock` gets `text-shadow: 0 1px 3px rgb(0 0 0 / .45)` under `:root[data-wallpaper='image']`. Sliders in Appearance under the wallpaper controls.
- [ ] **Step 4:** Run `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: adjustable wallpaper dimming and panel opacity`.

### Task 4: The pure suggestion ranking

**Files:**
- Create: `src/core/suggest.ts`
- Modify: `src/core/search.ts` (export what `suggest.ts` needs: `fold`, the tab match rank, `webResult`; extend `SearchResult`)
- Test: `tests/unit/suggest.test.ts`

**Interfaces:**
- Consumes: `search(state, query, limit)` from Task 1.
- Produces (in `src/core/suggest.ts`):
  ```ts
  export interface HistoryPage { url: string; title: string; visitCount: number; lastVisitTime: number }
  export interface Remote { pages: HistoryPage[]; searches: string[]; google: string[] }
  export function suggest(state: AppState, query: string, remote: Remote | undefined, limit: number): SearchResult[]
  export function normalizeUrl(url: string): string          // drops scheme, leading "www.", trailing "/", "#hash"; lower-cases the host
  export function searchTermOf(url: string): string | undefined // "q" of https://(www.)google.<tld>[.<tld>]/search?q=…, else undefined
  export function completionFor(typed: string, results: SearchResult[]): { resultId: string; rest: string } | undefined
  ```
  `SearchResult.kind` gains `'history' | 'pastSearch' | 'suggestion'`; `SearchResult` gains optional `url?: string` (set for tabs, links and history pages) and `switchTab?: true` (strong open-tab rows, shown as "Switch to this tab").

- [ ] **Step 1: Failing tests** (`tests/unit/suggest.test.ts`), with a state holding tab `Kịch bản Gemini` at `https://gemini.google.com/app/1`, a Frequent link to `https://github.com/`, and
  `remote = { google: ['gemini', 'gemini neon', 'ge', 'genshin', 'gecko', 'gemma'], searches: ['gemini hack user', 'gemini neon'], pages: [ {url:'https://gemini.google.com/app/1',…}, {url:'https://www.genius.com/x',title:'Haha, Hi Lyrics',visitCount:3,…}, {url:'chrome://settings',…}, {url:'https://github.com',…} ] }`:
  - `orders sections: strong tabs, Google Search row, Google suggestions, past searches, history pages, the rest` — for `ge`: kinds in order `tab(switchTab), web, suggestion×4, pastSearch, history`.
  - `caps sections at 3/4/3/5`.
  - `a strong tab match needs a prefix of title or address or every word starting a title word` — query `mini` gives no `switchTab` row (it falls to the rest).
  - `history drops pages that are open tabs or Frequent links, after normalising` (`gemini.google.com/app/1`, `github.com` vs `https://github.com/`).
  - `the same text appears once among suggestions and past searches, in the higher section` (`gemini neon`) and `a suggestion equal to the query is dropped` (`ge`).
  - `history keeps only allowed addresses` (`chrome://settings` absent).
  - `without remote, equals today's search() but with strong tabs and the web row first`.
  - `empty query ignores remote` (same as `search(state, '', limit)`).
  - `searchTermOf` reads `https://www.google.com/search?q=a+b&x=1` → `a b`, `https://www.google.com.vn/search?q=x` → `x`, `https://maps.google.com/search?q=x` → `undefined`.
  - `completionFor('ge', results)` → `{ resultId: <tab row>, rest: 'mini.google.com/app/1' }`; `completionFor('GE', …)` same; `completionFor('mini', …)` → `undefined`; `completionFor('https://ge', …)` completes against the full address.
- [ ] **Step 2:** Run `npx vitest run tests/unit/suggest.test.ts` → FAIL.
- [ ] **Step 3:** Implement. History pages ranked by match quality (the `search.ts` ranks), then `visitCount` desc, then `lastVisitTime` desc. `completionFor` looks only at the first result with a `url` among rows of kind `tab`(switchTab) or `history`, comparing the typed text case-insensitively against the address with `https?://` and `www.` removed (or the full address when the typed text itself starts with a scheme).
- [ ] **Step 4:** Run `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: rank open tabs, Google suggestions, past searches and history together`.

### Task 5: History and Google sources in the host

**Files:**
- Modify: `src/host/Host.ts`, `src/host/ExtensionHost.ts`, `src/host/DemoHost.ts`, `tests/ui/fakeHost.ts`, `public/manifest.json`
- Create: `src/host/remoteSuggestions.ts`
- Test: `tests/unit/remoteSuggestions.test.ts`

**Interfaces:**
- Consumes: `Remote`, `HistoryPage`, `searchTermOf` (Task 4).
- Produces: `Host.suggest?(query: string, options: { google: boolean; signal: AbortSignal }): Promise<Remote>`; in `remoteSuggestions.ts`:
  `fetchRemote(query, options, deps: { history: (q: { text: string; maxResults: number; startTime: number }) => Promise<chrome.history.HistoryItem[]>; fetch: typeof fetch }): Promise<Remote>` — never rejects except with the signal's abort; any history/Google failure gives an empty list for that part. `searches` = `searchTermOf` of history items, de-duplicated (case-insensitive), most recent first, filtered to those containing the folded query; `pages` = the other history items with allowed URLs.
  `fakeHost.suggest` is a `vi.fn` resolving `{ pages: [], searches: [], google: [] }` by default; DemoHost returns a few canned entries matching the query.

- [ ] **Step 1: Failing tests** (`tests/unit/remoteSuggestions.test.ts`, with stub `history`/`fetch`):
  - `asks Google only when google is true, with the encoded query` (`a&b` → `q=a%26b`, `client=chrome`).
  - `google failure leaves the section out` — fetch rejects / returns `<html>` / returns `{}` → `google: []`, pages still present, promise resolves.
  - `splits history into past searches and pages`.
  - `rejects with AbortError when the signal aborts`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; `ExtensionHost.suggest` calls `fetchRemote` with `chrome.history.search` and `fetch`. Manifest: add `"history"` to `permissions`. Check the built extension page's CSP permits the Google request (default MV3 extension-page CSP does not restrict `connect-src`; if a `content_security_policy` is added later it must allow `https://suggestqueries.google.com`).
- [ ] **Step 4:** Run `npm run typecheck && npm test` → PASS.
- [ ] **Step 5:** Commit `feat: history and Google suggestion sources`.

### Task 6: Shared search box logic, result rows and inline completion; Palette uses them

**Files:**
- Create: `src/ui/search/useSearchBox.ts`, `src/ui/search/ResultRow.tsx`, `src/ui/search/useRunResult.ts`, `src/ui/search/search.css`
- Modify: `src/ui/Palette.tsx`, `src/ui/useUi.tsx`
- Test: `tests/ui/palette.test.tsx`

**Interfaces:**
- Consumes: `suggest`, `completionFor` (Task 4), `Host.suggest` (Task 5), `settings.googleSuggestions` (Task 2).
- Produces:
  - `useRunResult(): (result: SearchResult) => void` — today's `run` from `Palette.tsx` (commands, `ui` actions, `stashWorkspace`); `history`/`pastSearch`/`suggestion` rows dispatch `openUrl` (`suggestion`/`pastSearch` via `resolveInput`).
  - `useSearchBox({ limit, initialQuery, onRun, onEscape }): { query, results, at, inputProps, optionProps(index), listId }` — `inputProps` spreads onto the `<input role="combobox">` (value, onChange, onKeyDown, onCompositionStart/End, aria-*); owns typed text, debounced `host.suggest` (100 ms, `AbortController`, empty query → no call), the marked row kept by id across result waves, the default mark (first `switchTab` row, else the `web` row), and inline completion (sets the input value to typed + rest and selects the rest via `setSelectionRange`).
  - `<ResultRow result state selected id onPick onHover />` — favicon for rows with `url`, `Search` icon for `suggestion`, `History` icon for `pastSearch`, today's icons for commands/web; a `Switch to this tab` chip when `switchTab`; the sleeping mark as today.
  - `useUi`: `paletteOpen` unchanged plus `paletteQuery: string` and `openPalette(query?: string)`.
- [ ] **Step 1: Failing tests** (`tests/ui/palette.test.tsx`, `host.suggest` resolving remote data, fake timers or `waitFor`):
  - `shows history and Google rows after typing pauses, in section order`.
  - `drops late answers for older queries` — resolve the `ge` answer after `gem` was typed; only `gem` rows appear.
  - `typing "ge" completes to gemini.google.com/app/1 with the rest selected; Enter switches to that tab`.
  - `Backspace removes only the completion; Enter then searches Google for "ge"`.
  - `a late history answer completes only if the text is unchanged, the caret is at the end and the last key was not Backspace`.
  - `no completion while composing` — `compositionStart`, change to `ge`, no selection; Enter during composition runs nothing.
  - `the marked row stays on the same result when late rows arrive`.
  - `googleSuggestions off: host.suggest is called with google: false`.
  - Existing palette tests keep passing (update expectations only where the new sections legitimately appear; with the default empty remote they should not change).
- [ ] **Step 2:** Run `npx vitest run tests/ui/palette.test.tsx` → new tests FAIL.
- [ ] **Step 3:** Implement and switch `Palette.tsx` to `useSearchBox` + `ResultRow` (look unchanged; placeholder `Search tabs, history and the web`; opens with `paletteQuery` as its initial text).
- [ ] **Step 4:** Run `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: Ctrl+K suggests from history and Google, with inline completion`.

### Task 7: The start-page search field

**Files:**
- Create: `src/ui/search/SearchField.tsx`
- Modify: `src/ui/App.tsx` (render order: `TopBar`, `Frequent`, `SearchField`, `Board`), `src/ui/search/search.css`, `src/ui/settings/About.tsx` (shortcut list: `/`)
- Test: `tests/ui/searchField.test.tsx`

**Interfaces:**
- Consumes: `useSearchBox`, `ResultRow`, `useRunResult` (Task 6); `openPalette(query)`; `isTyping`, `isOverlayOpen` from `shortcuts.ts`.

- [ ] **Step 1: Failing tests** (`tests/ui/searchField.test.tsx`):
  - `the field is on the page with placeholder "Search Google or type a URL" and no dropdown until typed`.
  - `typing shows at most 8 rows below the field; Enter runs the marked row`.
  - `"/" outside text fields focuses the field; inside a note it types "/"`.
  - `Escape closes the dropdown and keeps the text; a second Escape clears it`; `clicking outside closes it and keeps the text`.
  - `Ctrl+K while typing "gith" opens the palette with "gith" in it`.
  - `Frequent open pushes the field down` (Frequent renders before the field in the DOM).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement: centred, width `min(640px, 100% - 32px)`, height 48px, rounded, search icon left; dropdown absolutely positioned under it, above the board (z-index under dialogs), styles from the palette's row styles in `search.css`. Ctrl+K handling: when the field has focus, the Palette's global handler opens with the field's typed text (pass through `openPalette`).
- [ ] **Step 4:** Run `npm test` → PASS. Run `npm run dev`, open `http://localhost:5173/?demo`, type `gi`: rows appear under the field; take a screenshot for the reviewer.
- [ ] **Step 5:** Commit `feat: a search field on the start page`.

### Task 8: Settings switch, README, version, e2e

**Files:**
- Modify: `src/ui/settings/ChromeSection.tsx` (or the section holding Chrome-related switches), `README.md`, `package.json`, `public/manifest.json`
- Test: `tests/ui/settings.test.tsx`, `tests/e2e/ui.spec.ts`

- [ ] **Step 1: Failing tests:** `settings has a "Google suggestions" switch with help "Sends what you type to Google", on by default, dispatching { googleSuggestions: false }`; e2e `the start page field suggests a visited page from history`: in the extension, visit a local test page (served by the fixture) titled `Orchestab history probe`, open the app, type `Orchestab history`, expect a row with that title.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Add the switch. Version `0.2.0` in both files. README: permissions list gains `history` ("read history to suggest pages and past searches as you type"); replace "Orchestab itself makes no network requests…" with: with Google suggestions on, what you type in the search field or palette is sent to Google's suggestion service; nothing else leaves the computer; no analytics. Keyboard shortcuts gain `/`. Verified checklist gains: `[ ] Search field: type the start of a site you visited; it completes in blue; Backspace removes the completion; Enter opens it.`
- [ ] **Step 4:** Run `npm run typecheck && npm test && npm run build:ext && npm run e2e && npm run package` → all pass, `release/orchestab-extension-0.2.0.zip` exists.
- [ ] **Step 5:** Commit `feat: Google suggestions switch; 0.2.0`.

### After the tasks (controller, not an implementer)

- Ask the owner before switching GitHub Pages off (`gh api -X DELETE repos/khoa-nhd/orchestab/pages`), pushing `main`, and publishing the `v0.2.0` release with the zip.
