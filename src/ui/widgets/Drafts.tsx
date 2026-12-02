import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { AppState, Id, Widget } from '../../core/types';
import type { Host } from '../../host/Host';
import { useHost } from '../useHost';
import { Draft } from './draft';
import { LinkForms, type Forms } from './linkForms';

/** What has been typed and is not in the state yet, above the widgets: they come and go. */
export class DraftStore {
  readonly forms = new LinkForms();
  private readonly drafts = new Map<Id, Draft<unknown>>();

  constructor(private readonly host: Host) {}

  /** The draft of a widget, which is made when there is none. */
  of<T>(id: Id, read: (state: AppState) => T | undefined, save: (value: T) => Promise<boolean>): Draft<T> {
    const known = this.drafts.get(id);
    if (known) return known as unknown as Draft<T>;
    const draft = new Draft(() => read(this.host.getState()), save);
    this.drafts.set(id, draft as unknown as Draft<unknown>);
    return draft;
  }

  /** The widget with what is typed in it. */
  latest(widget: Widget): Widget {
    const value = this.drafts.get(widget.id)?.shown()?.value;
    if (value === undefined) return widget;
    if (widget.kind === 'note') return { ...widget, text: value as string };
    return widget.kind === 'todo' ? { ...widget, items: value as typeof widget.items } : widget;
  }

  readonly flush = (): void => {
    for (const draft of this.drafts.values()) draft.flush();
  };

  /** Flushes, and waits for the saves to be answered. */
  readonly saved = async (): Promise<void> => {
    await Promise.all([...this.drafts.values()].map((draft) => draft.saved()));
  };

  /** From now on it follows the state, and saves before the page goes away. */
  connect(): () => void {
    const update = () => {
      const { widgets } = this.host.getState();
      for (const [id, draft] of [...this.drafts]) {
        if (widgets[id]) {
          draft.stateChanged();
        } else {
          draft.drop();
          this.drafts.delete(id);
        }
      }
      this.forms.close(...[...this.forms.all().values()].filter((f) => !widgets[f.widgetId]).map((f) => f.key));
    };
    update();
    const onVisibility = () => { if (document.visibilityState === 'hidden') this.flush(); };
    const unsubscribe = this.host.subscribe(update);
    window.addEventListener('pagehide', this.flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', this.flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }
}

const DraftContext = createContext<DraftStore | null>(null);

export function DraftProvider({ children }: { children: ReactNode }) {
  const host = useHost();
  const store = useMemo(() => new DraftStore(host), [host]);
  useEffect(() => store.connect(), [store]);
  return <DraftContext value={store}>{children}</DraftContext>;
}

export function useDrafts(): DraftStore {
  const store = useContext(DraftContext);
  if (!store) throw new Error('No drafts');
  return store;
}

export function useLinkForms(): Forms {
  const { forms } = useDrafts();
  return useSyncExternalStore(forms.subscribe, forms.all);
}

/** The draft of a widget, and what to show: the draft's value, or else the state's. */
export function useDraft<T>(
  id: Id, value: T, read: (state: AppState) => T | undefined, save: (value: T) => Promise<boolean>,
): { draft: Draft<T>; value: T; current: () => T } {
  const draft = useDrafts().of(id, read, save);
  const shown = useSyncExternalStore(draft.subscribe, draft.shown);
  useEffect(() => draft.release, [draft]); // also flushes
  return { draft, value: shown ? shown.value : value, current: () => draft.current() ?? value };
}
