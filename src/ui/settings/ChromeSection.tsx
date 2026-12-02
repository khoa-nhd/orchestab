import { useAppState } from '../useHost';
import { Switch } from './fields';
import { useSetSettings } from './useSettings';

export function ChromeSection() {
  const { settings } = useAppState();
  const set = useSetSettings();
  return (
    <>
      <Switch
        label="Sync Chrome tab groups" checked={settings.syncChromeGroups} onChange={(syncChromeGroups) => set({ syncChromeGroups })}
        help="Groups here and tab groups in Chrome follow each other. Turned back on, the groups here win."
      />
      <Switch
        label="Pinned Orchestab tab" checked={settings.pinAppTab} onChange={(pinAppTab) => set({ pinAppTab })}
        help="Each window gets Orchestab as its first, pinned tab, at once when turned on. Turning it off closes no tab."
      />
      <Switch
        label="Open Orchestab in new tabs" checked={settings.overrideNewTab} onChange={(overrideNewTab) => set({ overrideNewTab })}
        help="Applies from the next new tab. Off, new tabs show Chrome's own page."
      />
      <Switch
        label="Google suggestions" checked={settings.googleSuggestions} onChange={(googleSuggestions) => set({ googleSuggestions })}
        help="Sends what you type to Google"
      />
    </>
  );
}
