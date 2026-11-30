import type { Id } from '../../core/types';

const KEY = 'linkForms'; // in sessionStorage: a reload keeps what is written

/** An open form: for a new link of a widget, or for one of its links. */
export interface FormDraft {
  key: string; widgetId: Id;
  linkId: Id | null; // null: a new one
  url: string; title: string;
  written: boolean; // the user has changed something
  fresh: boolean; // just opened: it takes the focus
  saving: boolean;
}
export type Forms = ReadonlyMap<string, FormDraft>;

const keyOf = (widgetId: Id, linkId: Id | null) => JSON.stringify([widgetId, linkId]);

function restore(): Forms {
  const forms = new Map<string, FormDraft>();
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Partial<FormDraft>[];
    for (const { widgetId, linkId, url, title } of stored) {
      const isLink = linkId === null || typeof linkId === 'string';
      if (typeof widgetId !== 'string' || !isLink || typeof url !== 'string' || typeof title !== 'string') continue;
      const key = keyOf(widgetId, linkId);
      forms.set(key, { key, widgetId, linkId, url, title, written: true, fresh: false, saving: false });
    }
  } catch { /* unreadable or not allowed: there are none */ }
  return forms;
}

/** The forms that are open, whether or not their widgets are shown. */
export class LinkForms {
  private forms = restore();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly all = (): Forms => this.forms;

  has(widgetId: Id): boolean {
    return [...this.forms.values()].some((f) => f.widgetId === widgetId);
  }

  open(widgetId: Id, linkId: Id | null, initial: { url: string; title: string }): void {
    const key = keyOf(widgetId, linkId);
    const form = this.forms.get(key) ?? { key, widgetId, linkId, ...initial, written: false, saving: false };
    this.put([...this.forms.values()].filter((f) => f.key !== key).concat({ ...form, fresh: true }));
  }

  change(key: string, patch: Partial<Pick<FormDraft, 'url' | 'title' | 'written' | 'fresh' | 'saving'>>): void {
    if (this.forms.has(key)) this.put([...this.forms.values()].map((f) => (f.key === key ? { ...f, ...patch } : f)));
  }

  close(...keys: string[]): void {
    if (keys.some((key) => this.forms.has(key))) this.put([...this.forms.values()].filter((f) => !keys.includes(f.key)));
  }

  private put(forms: FormDraft[]): void {
    this.forms = new Map(forms.map((f) => [f.key, f]));
    const written = forms.filter((f) => f.written).map(({ widgetId, linkId, url, title }) => ({ widgetId, linkId, url, title }));
    try {
      if (written.length > 0) sessionStorage.setItem(KEY, JSON.stringify(written));
      else sessionStorage.removeItem(KEY);
    } catch { /* not allowed: a reload forgets them */ }
    for (const listener of [...this.listeners]) listener();
  }
}
