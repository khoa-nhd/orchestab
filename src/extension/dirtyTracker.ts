/** Content script. Tells the extension that a page holds unsaved text, as a yes or no and nothing else. */
const NOT_TEXT = new Set(['search', 'password', 'checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image', 'hidden']);

function isEditable(target: EventTarget | undefined): boolean {
  if (target instanceof HTMLInputElement) return !NOT_TEXT.has(target.type);
  return target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
}

/** Returns a function that stops tracking. */
export function trackDirty(doc: Document, send: (message: { type: 'dirty'; value: boolean }) => void): () => void {
  let dirty = false;
  let sentAt = ''; // the extension drops the flag when the address changes
  const set = (value: boolean) => {
    dirty = value;
    sentAt = doc.location.href;
    try {
      send({ type: 'dirty', value });
    } catch { /* the extension was reloaded: the new one has its own tracker */ }
  };
  const onInput = (e: Event) => {
    if ((!dirty || sentAt !== doc.location.href) && isEditable(e.composedPath()[0])) set(true);
  };
  const onSubmit = () => set(false);
  const onShow = (e: PageTransitionEvent) => {
    if (e.persisted && dirty) set(true);
  };
  doc.defaultView?.addEventListener('pageshow', onShow);
  doc.addEventListener('input', onInput, true);
  doc.addEventListener('submit', onSubmit, true);
  return () => {
    doc.defaultView?.removeEventListener('pageshow', onShow);
    doc.removeEventListener('input', onInput, true);
    doc.removeEventListener('submit', onSubmit, true);
  };
}

if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
  trackDirty(document, (message) => { chrome.runtime.sendMessage(message).catch(() => {}); });
}
