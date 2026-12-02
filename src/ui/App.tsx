import { lazy, Suspense, useEffect, useMemo } from 'react';
import type { Host } from '../host/Host';
import { Board } from './Board';
import { MenuProvider } from './ContextMenu';
import { DndProvider } from './dnd/DndProvider';
import { Marquee } from './dnd/Marquee';
import { SelectionProvider } from './dnd/useSelection';
import { Frequent } from './Frequent';
import { InactiveDrawer } from './InactiveDrawer';
import { InstallBanner, InstallHelp } from './InstallBanner';
import { optimistic } from './optimistic';
import './theme.css';
import './shell.css';
import './board.css';
import './overlays.css';
import './dnd/dnd.css';
import './widgets.css';
import './drawer.css';
import { Palette } from './Palette';
import { ToastProvider, useToast } from './Toasts';
import { TopBar } from './TopBar';
import { Undo } from './Undo';
import { HostContext, useAppState, useHost } from './useHost';
import { useTheme } from './useTheme';
import { UiProvider, useUi } from './useUi';
import { DraftProvider } from './widgets/Drafts';
import { Wallpaper } from './Wallpaper';

const SettingsPanel = lazy(() => import('./Settings'));

export function App({ host }: { host: Host }) {
  const shown = useMemo(() => optimistic(host), [host]);
  return (
    <HostContext value={shown}>
      <ToastProvider>
        <DraftProvider>
          <UiProvider>
            <MenuProvider>
              <SelectionProvider>
                <DndProvider>
                  <Shell />
                </DndProvider>
              </SelectionProvider>
            </MenuProvider>
          </UiProvider>
        </DraftProvider>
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
      <Wallpaper wallpaper={settings.wallpaper} />
      <TopBar />
      {!host.capabilities.liveTabs && <InstallBanner />}
      <Marquee>
        <Frequent workspaceId={activeWorkspaceId} />
        <Board key={activeWorkspaceId} board="tabs" workspaceId={activeWorkspaceId} />
        <InactiveDrawer key={`inactive:${activeWorkspaceId}`} workspaceId={activeWorkspaceId} />
      </Marquee>
      <Palette />
      <Settings />
      <Install />
      <Undo />
    </>
  );
}

function Install() {
  const ui = useUi();
  return ui.installHelpOpen ? <InstallHelp onClose={() => ui.setInstallHelpOpen(false)} /> : null;
}

function Settings() {
  const ui = useUi();
  if (!ui.settingsOpen) return null;
  return <Suspense fallback={null}><SettingsPanel onClose={() => ui.setSettingsOpen(false)} /></Suspense>;
}
