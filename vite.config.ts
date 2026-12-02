import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

// `npm run dev` serves the page; build:ext builds the extension from it (scripts/build-ext.mjs).
export default defineConfig({
  plugins: [react()], base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
});
