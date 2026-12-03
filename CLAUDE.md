# Orchestab

Chrome MV3 extension (no web build). It replaces Chrome's tab strip with a start page: workspaces, groups, tiles,
sleep/Inactive autopilot, a search field and a Ctrl+K palette with history and Google suggestions, wallpaper.
Repo: https://github.com/khoa-nhd/orchestab. Users install the zip from GitHub Releases (unpacked extension).

Stack: React 19, TypeScript, Vite, zod 4, Vitest (unit + jsdom ui), Playwright e2e on the built extension.

## Layout

- `src/core/` — pure logic, no Chrome: state types, commands (`apply.ts`, `commands/`), schema and defaults,
  autopilot, ingest of Chrome's tabs, group sync, search and suggestion ranking.
- `src/extension/` — service worker. `engine.ts` is the only writer of the state: one queue of jobs
  (load → change → save → act on Chrome → `settle`). `chromeApi.ts` is the Chrome surface it uses.
- `src/host/` — what the page talks to: `ExtensionHost` (real), `DemoHost` (dev and tests only).
- `src/ui/` — React page.
- `tests/unit` (fakes: `fakeApi.ts`, `fakeChrome.ts`), `tests/ui` (`fakeHost.ts`), `tests/e2e`.
- `docs/superpowers/specs/` and `plans/` — the agreed designs. Read the relevant spec before changing a feature;
  the newer spec wins where two disagree.

## Commands

- `npm test` — unit + ui tests
- `npm run typecheck` — run it too: Vitest does not type-check
- `npm run e2e` — builds the extension and runs Playwright
- `npm run dev` — dev server; open with `?demo` for demo data
- `npm run package` — builds `release/orchestab-extension-<version>.zip`

## Rules for changes

- Saved data must keep loading: new settings get defaults through `fillSettings` / `SETTING_DEFAULTS` in
  `src/core/schema.ts`, so older states and backups are never refused.
- A behaviour change gets a test, and the README (Known limits, hand checks) and Settings/About text follow it.
- About and README must say truthfully what is sent off the computer and which permissions are used.

## Release

1. Bump the version in `package.json`, `package-lock.json` (top two entries) and `public/manifest.json`.
2. `npm run typecheck`, `npm test`, `npm run e2e` all green.
3. Commit, push `main`, `npm run package`.
4. `gh release create v<version> release/orchestab-extension-<version>.zip --repo khoa-nhd/orchestab --target main`
   with short notes: what changed, how to update (replace the folder's files, Reload in `chrome://extensions`).
GitHub Pages is off; the repo homepage points to the latest release.

## Working with the owner

- Talk in Vietnamese. Ask decisions as clickable questions (AskUserQuestion), recommended option first.
- Ask before outward actions: push, merge, release, anything on GitHub. A "go" covers only what was asked.
- Never read `C:\Users\dangkhoa\.claude`. Never delete files you did not create.
- Keep the existing git author and email.
