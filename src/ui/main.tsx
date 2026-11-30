import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import { ExtensionHost } from '../host/ExtensionHost';
import type { Host } from '../host/Host';
import { App } from './App';

z.config({ jitless: true }); // the extension's CSP refuses code made at run time

async function createHost(): Promise<Host | null> {
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) return new ExtensionHost();
  if (!import.meta.env.DEV) return null;
  const { DemoHost } = await import('../host/DemoHost');
  return new DemoHost();
}

const root = createRoot(document.getElementById('root')!);
const host = await createHost();
if (host) {
  await host.ready;
  root.render(<App host={host} />);
} else {
  root.render(<header className="topbar"><h1 className="wordmark">Orchestab</h1></header>);
}
