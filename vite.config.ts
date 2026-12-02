import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

/** The extension's manifest comes with the shared public folder; the web version has no use for it. */
function withoutManifest(): Plugin {
  let outDir = '';
  return {
    name: 'without-manifest', apply: 'build',
    configResolved: (config) => { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle: () => rm(path.join(outDir, 'manifest.json'), { force: true }),
  };
}

// build:ext builds in the mode 'extension'; everything else is the web version, which has no extension code in it.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'extension' ? [] : [withoutManifest()])], base: './', build: { outDir: 'dist/web' },
  define: { __APP_VERSION__: JSON.stringify(version), __TARGET__: JSON.stringify(mode === 'extension' ? 'extension' : 'web') },
}));
