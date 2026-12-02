import { X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { About } from './settings/About';
import { Appearance } from './settings/Appearance';
import { Backup } from './settings/Backup';
import { ChromeSection, hasChromeSettings } from './settings/ChromeSection';
import { hasTabSettings, TabsMemory } from './settings/TabsMemory';
import { useHost } from './useHost';
import './settings.css';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled, [hidden]), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="settings-section" aria-labelledby={id}>
      <h3 id={id} className="settings-heading">{title}</h3>
      {children}
    </section>
  );
}

/**
 * A panel at the right edge. Like a dialog, it keeps the focus until it is closed, and then gives it back.
 * Loaded when first opened: it is not needed for the board.
 */
export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { capabilities } = useHost();
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => opener?.focus();
  }, []);

  // On the document: the focus may be on nothing, after the button that had it went away.
  useEffect(() => {
    const onDocumentKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab' && !panel.current?.contains(document.activeElement)) {
        e.preventDefault();
        stopsIn(panel.current!).at(e.shiftKey ? -1 : 0)?.focus();
      }
    };
    document.addEventListener('keydown', onDocumentKey);
    return () => document.removeEventListener('keydown', onDocumentKey);
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
      const stops = stopsIn(panel.current!);
      // A group of radio buttons is one stop: the browser moves within it, only the ends matter here.
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const edge = e.shiftKey ? 0 : stops.length - 1;
      const outside = at < 0;
      if (!outside && at !== edge && !isLastOfRadios(stops, at, e.shiftKey)) return;
      e.preventDefault();
      stops.at(e.shiftKey ? -1 : 0)?.focus();
    }
  };

  return createPortal(
    <div className="backdrop settings-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} className="settings" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <header className="settings-header">
          <h2 id={titleId} className="settings-title">Settings</h2>
          <button className="icon-button" aria-label="Close settings" title="Close" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="settings-body">
          <Section title="Appearance"><Appearance /></Section>
          {hasTabSettings(capabilities) && <Section title="Tabs & memory"><TabsMemory /></Section>}
          {hasChromeSettings(capabilities) && <Section title="Chrome"><ChromeSection /></Section>}
          <Section title="Backup"><Backup /></Section>
          <Section title="About"><About /></Section>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const stopsIn = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden]'));

/** Whether the stop is a radio button whose group reaches the edge: Tab from any of them leaves the group. */
function isLastOfRadios(stops: HTMLElement[], at: number, backwards: boolean): boolean {
  const here = stops[at] as HTMLInputElement;
  if (here.type !== 'radio') return false;
  const same = (el: HTMLElement | undefined) => el instanceof HTMLInputElement && el.type === 'radio' && el.name === here.name;
  let i = at;
  while (same(stops[i + (backwards ? -1 : 1)])) i += backwards ? -1 : 1;
  return i === (backwards ? 0 : stops.length - 1);
}
