// Builds dist/extension: the pages, then the service worker and the content script.
import { rename } from 'node:fs/promises';
import { build } from 'vite';

const outDir = 'dist/extension';
await build({ mode: 'extension', build: { outDir, emptyOutDir: true, rollupOptions: { input: ['index.html', 'newtab.html'] } } });
await rename(`${outDir}/index.html`, `${outDir}/app.html`);
for (const mode of ['background', 'dirtyTracker']) await build({ configFile: 'vite.worker.config.ts', mode });
