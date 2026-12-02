import { Copy, ExternalLink } from 'lucide-react';
import { useToast } from '../Toasts';
import { useDispatch, useHost } from '../useHost';

const SHORTCUT_PAGE = 'chrome://extensions/shortcuts';

/** `extension`: only the extension has it. */
const SHORTCUTS: [keys: string, what: string, extension?: true][] = [
  ['Alt+Q', 'Open Orchestab, from any page', true], ['Ctrl+K', 'Search tabs, links and the web'], ['F', 'Show or hide Frequent'],
  ['Ctrl+Z', 'Undo the last close or move'], ['Delete', 'Close the focused tab'],
];

const PERMISSIONS: [name: string, why: string][] = [
  ['Tabs', 'See your tabs, to show and arrange them here.'],
  ['Tab groups', "Keep Chrome's tab groups in step with the groups here."],
  ['Storage', 'Keep your workspaces on this computer, however large they grow.'],
  ['Alarms', 'Check once a minute which tabs are idle.'],
  ['Scripting', 'Watch for unsaved text in pages that were open before Orchestab came.'],
  ['Site icons', 'Show the icons of sites without asking the sites themselves.'],
  ['All sites', 'Notice unsaved text in forms, so those tabs never sleep. Page text is never read or stored.'],
];

export function About() {
  const { capabilities } = useHost();
  const dispatch = useDispatch();
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SHORTCUT_PAGE);
      toast('Copied');
    } catch {
      toast("The address couldn't be copied");
    }
  };
  return (
    <>
      <p className="setting-label">{`Version ${__APP_VERSION__}`}</p>
      <p className="setting-help">Everything stays on this computer. Orchestab sends nothing anywhere.</p>
      <p className="setting-subtitle">Keyboard shortcuts</p>
      <dl className="facts">
        {SHORTCUTS.filter(([, , extension]) => !extension || capabilities.liveTabs).map(([keys, what]) => (
          <div key={keys} className="fact"><dt><kbd>{keys}</kbd></dt><dd>{what}</dd></div>
        ))}
      </dl>
      {capabilities.liveTabs && (
        <>
          <p className="setting-help">Change Alt+Q at</p>
          <div className="setting-actions">
            <code className="address">{SHORTCUT_PAGE}</code>
            <button className="icon-button" aria-label="Copy address" title="Copy address" onClick={() => void copy()}>
              <Copy size={14} />
            </button>
            <button
              className="icon-button" aria-label="Open shortcut settings" title="Open shortcut settings"
              onClick={() => void dispatch({ type: 'openUrl', url: SHORTCUT_PAGE })}
            >
              <ExternalLink size={14} />
            </button>
          </div>
          <p className="setting-subtitle">Permissions</p>
          <dl className="facts">
            {PERMISSIONS.map(([name, why]) => (
              <div key={name} className="fact"><dt>{name}</dt><dd>{why}</dd></div>
            ))}
          </dl>
        </>
      )}
    </>
  );
}
