import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { normalizeDomain } from '../../core/autopilot';
import { useAppState, useHost } from '../useHost';
import { NumberField, Switch } from './fields';
import { useSetSettings } from './useSettings';

/** Whether anything moves tabs by itself here: on the web nothing does, so there is nothing to set. */
export const hasTabSettings = ({ sleep, liveTabs }: { sleep: boolean; liveTabs: boolean }) => sleep || liveTabs;

export function TabsMemory() {
  const { settings } = useAppState();
  const { capabilities } = useHost();
  const set = useSetSettings();
  return (
    <>
      {capabilities.sleep && (
        <div className="setting-group">
          <Switch
            label="Put idle tabs to sleep" checked={settings.sleepEnabled} onChange={(sleepEnabled) => set({ sleepEnabled })}
            help="A sleeping tab keeps its place and frees its memory. It wakes when you open it."
          />
          <NumberField
            label="Sleep after" unit="minutes" min={1} max={1440} value={settings.sleepAfterMinutes} disabled={!settings.sleepEnabled}
            onCommit={(sleepAfterMinutes) => set({ sleepAfterMinutes })}
          />
        </div>
      )}
      <div className="setting-group">
        <Switch
          label="Move idle tabs to Inactive" checked={settings.inactiveEnabled} onChange={(inactiveEnabled) => set({ inactiveEnabled })}
          help="Tabs left alone for days are closed and kept in Inactive, ready to restore."
        />
        <NumberField
          label="Move to Inactive after" unit="days" min={1} max={365} value={settings.inactiveAfterDays}
          disabled={!settings.inactiveEnabled} onCommit={(inactiveAfterDays) => set({ inactiveAfterDays })}
        />
      </div>
      <Domains domains={settings.neverSleepDomains} set={(neverSleepDomains) => set({ neverSleepDomains })} />
    </>
  );
}

function Domains({ domains, set }: { domains: string[]; set: (domains: string[]) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  const helpId = useId();
  const errorId = useId();
  const add = () => {
    if (text.trim() === '') return;
    const domain = normalizeDomain(text);
    if (!domain) return setError(true);
    setText('');
    setError(false);
    if (!domains.some((d) => normalizeDomain(d) === domain)) set([...domains, domain]);
  };
  return (
    <div className="setting-group">
      <label className="setting-label" htmlFor={`${helpId}-input`}>Never sleep on</label>
      <p id={helpId} className="setting-help">Tabs on these sites, and their subdomains, never sleep or move to Inactive by themselves.</p>
      <div className="domain-add">
        <input
          id={`${helpId}-input`} className="text-input" placeholder="example.com" value={text} spellCheck={false} autoComplete="off"
          aria-describedby={error ? errorId : helpId} aria-invalid={error || undefined}
          onChange={(e) => { setText(e.target.value); setError(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
        />
        <button className="button" aria-label="Add domain" onClick={add}><Plus size={14} aria-hidden="true" />Add</button>
      </div>
      {error && <p id={errorId} className="setting-error">Enter a domain like example.com</p>}
      {domains.length > 0 && (
        <ul className="chips">
          {domains.map((d) => (
            <li key={d} className="chip">
              <span>{d}</span>
              <button className="chip-remove" aria-label={`Remove ${d}`} title="Remove" onClick={() => set(domains.filter((x) => x !== d))}>
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
