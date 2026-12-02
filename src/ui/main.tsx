import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import type { Host } from '../host/Host';
import { App } from './App';

z.config({ jitless: true }); // the extension's CSP refuses code made at run time

async function createHost(): Promise<Host> {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
    const { DemoHost } = await import('../host/DemoHost');
    return new DemoHost();
  }
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    const { ExtensionHost } = await import('../host/ExtensionHost');
    return new ExtensionHost();
  }
  // Outside the extension (plain `npm run dev`): demo data, so the dev server always renders something.
  const { DemoHost } = await import('../host/DemoHost');
  return new DemoHost();
}

const root = createRoot(document.getElementById('root')!);
const host = await createHost();
await host.ready;
root.render(<App host={host} />);