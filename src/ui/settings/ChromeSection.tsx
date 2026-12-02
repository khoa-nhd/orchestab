import { useAppState, useHost } from '../useHost';
import { Switch } from './fields';
import { useSetSettings } from './useSettings';

/** Whether the host has any of the Chrome settings. */
export const hasChromeSettings = ({ chromeGroups, liveTabs, newTabOverride }: { chromeGroups: boolean; liveTabs: boolean; newTabOverride: boolean }) => (
  chromeGroups || liveTabs || newTabOverride
);

export function ChromeSection() {
  const { settings } = useAppState();
  const { capabilities } = useHost();
  const set = useSetSettings();
  return (
    <>
      {capabilities.chromeGroups && (
        <Switch
          label="Sync Chrome tab groups" checked={settings.syncChromeGroups} onChange={(syncChromeGroups) => set({ syncChromeGroups })}
          help="Groups here and tab groups in Chrome follow each other. Turned back on, the groups here win."
        />
      )}
      {capabilities.liveTabs && (
        <Switch
          label="Pinned Orchestab tab" checked={settings.pinAppTab} onChange={(pinAppTab) => set({ pinAppTab })}
          help="Each window gets Orchestab as its first, pinned tab, at once when turned on. Turning it off closes no tab."
        />
      )}
      {capabilities.newTabOverride && (
        <Switch
          label="Open Orchestab in new tabs" checked={settings.overrideNewTab} onChange={(overrideNewTab) => set({ overrideNewTab })}
          help="Applies from the next new tab. Off, new tabs show Chrome's own page."
        />
      )}
    </>
  );
}
