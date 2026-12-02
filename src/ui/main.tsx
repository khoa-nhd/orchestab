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
  // Left out of the web version's bundle altogether: it has no chrome.* in it.
  if (__TARGET__ === 'extension' && typeof chrome !== 'undefined' && chrome.runtime?.id) {
    const { ExtensionHost } = await import('../host/ExtensionHost');
    return new ExtensionHost();
  }
  const { WebHost } = await import('../host/WebHost');
  return new WebHost();
}

const root = createRoot(document.getElementById('root')!);
const host = await createHost();
await host.ready;
root.render(<App host={host} />);