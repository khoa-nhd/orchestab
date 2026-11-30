import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import type { Tab } from '../core/types';
import { ExtensionHost } from '../host/ExtensionHost';
import type { Host } from '../host/Host';

z.config({ jitless: true }); // the extension's CSP refuses code made at run time

function App({ host }: { host: Host }) {
  const state = useSyncExternalStore((listener) => host.subscribe(listener), () => host.getState());
  const groups = state.workspaces[state.activeWorkspaceId]!.boards.tabs.flat()
    .flatMap((ref) => (ref.kind === 'group' ? [state.groups[ref.id]!] : []));
  const tile = (t: Tab) => (
    <li key={t.id}>
      <button data-tab-id={t.id} data-status={t.status} onClick={() => void host.dispatch({ type: 'openTab', tabId: t.id })}>
        <img src={host.faviconUrl(t.url, 16)} width={16} height={16} alt="" />
        {t.title || t.url}
      </button>
    </li>
  );
  return (
    <main>
      <h1>Orchestab</h1>
      {groups.map((g) => (
        <section key={g.id} data-color={g.color}>
          <h2>{g.title || 'Untitled'}</h2>
          <ul>{g.tabIds.map((id) => tile(state.tabs[id]!))}</ul>
        </section>
      ))}
    </main>
  );
}

const root = createRoot(document.getElementById('root')!);
if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
  const host = new ExtensionHost();
  void host.ready.then(() => root.render(<App host={host} />));
} else {
  root.render(<h1>Orchestab</h1>);
}
