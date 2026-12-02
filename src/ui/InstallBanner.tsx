import { Download, Puzzle, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useUi } from './useUi';
import './install.css';

const DISMISSED = 'orchestab.installBanner.dismissed';
const ZIP = './orchestab-extension.zip'; // put beside the page by the release, when it is there

function wasDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED) === '1';
  } catch {
    return false;
  }
}

/** On the web version: what the extension adds, once, until it is dismissed. */
export function InstallBanner() {
  const ui = useUi();
  const [dismissed, setDismissed] = useState(wasDismissed);
  const titleId = useId();
  if (dismissed) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED, '1');
    } catch { /* gone for this page only */ }
    setDismissed(true);
  };
  return (
    <section className="install-banner" aria-labelledby={titleId}>
      <Puzzle size={16} aria-hidden="true" className="install-icon" />
      <p className="install-text">
        <strong id={titleId}>Install the extension</strong>
        <span> to switch back to any open tab, put idle tabs to sleep and keep Chrome&apos;s tab groups in step.</span>
      </p>
      <button className="button" onClick={() => ui.setInstallHelpOpen(true)}>How to install</button>
      <button className="icon-button" aria-label="Dismiss" title="Dismiss" onClick={dismiss}><X size={14} /></button>
    </section>
  );
}

/** Whether the extension's zip is beside the page; undefined until known. */
function useZipThere(): boolean | undefined {
  const [there, setThere] = useState<boolean>();
  useEffect(() => {
    let live = true;
    fetch(ZIP, { method: 'HEAD' })
      .then((r) => r.ok, () => false)
      .then((ok) => { if (live) setThere(ok); });
    return () => { live = false; };
  }, []);
  return there;
}

/** The three steps to load the extension, as a dialog. */
export function InstallHelp({ onClose }: { onClose: () => void }) {
  const zip = useZipThere();
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => opener?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      const stops = [...dialog.current!.querySelectorAll<HTMLElement>('button, a[href]')];
      const at = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      if (at < 0) return stops.at(e.shiftKey ? -1 : 0)!.focus();
      stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
    }
  };

  return createPortal(
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialog} className="dialog install-help" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <p id={titleId} className="dialog-title">Install the Chrome extension</p>
        <ol className="install-steps">
          <li>
            <span>Unzip the extension to a folder you will keep.</span>
            {zip && (
              <a className="button install-download" href={ZIP} download>
                <Download size={14} aria-hidden="true" />Download the extension
              </a>
            )}
          </li>
          <li>Open <code className="address">chrome://extensions</code> and turn on Developer mode.</li>
          <li>Click Load unpacked and choose that folder.</li>
        </ol>
        <p className="dialog-text">What you keep here stays in this browser. To take it along, use Export backup in Settings, then Import backup in the extension.</p>
        <div className="dialog-buttons">
          <span className="spacer" />
          <button ref={close} className="button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
