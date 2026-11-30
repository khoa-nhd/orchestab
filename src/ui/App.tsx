import { useEffect } from 'react';
import type { Host } from '../host/Host';
import { Board } from './Board';
import { MenuProvider } from './ContextMenu';
import './theme.css';
import './shell.css';
import './board.css';
import './overlays.css';
import { ToastProvider, useToast } from './Toasts';
import { TopBar } from './TopBar';
import { HostContext, useAppState, useHost } from './useHost';
import { useTheme } from './useTheme';
import { UiProvider } from './useUi';

export function App({ host }: { host: Host }) {
  return (
    <HostContext value={host}>
      <ToastProvider>
        <UiProvider>
          <MenuProvider>
            <Shell />
          </MenuProvider>
        </UiProvider>
      </ToastProvider>
    </HostContext>
  );
}

function Shell() {
  const host = useHost();
  const toast = useToast();
  const { activeWorkspaceId, settings } = useAppState();
  useTheme(settings);
  useEffect(() => host.onNotice?.(toast), [host, toast]);
  return (
    <>
      <TopBar />
      <main>
        <Board key={activeWorkspaceId} board="tabs" workspaceId={activeWorkspaceId} />
      </main>
    </>
  );
}
