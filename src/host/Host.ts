import type { Remote } from '../core/suggest';
import type { Answer, AppState, Command } from '../core/types';

/** What the interface knows about where it runs. */
export interface Host {
  getState(): AppState; // once `ready` has resolved
  subscribe(listener: () => void): () => void;
  ready: Promise<void>;
  dispatch(command: Command): Promise<Answer>;
  /** Messages that did not come from a command of this page. */
  onNotice?(listener: (message: string) => void): () => void;
  faviconUrl(url: string, size: number): string;
  /** Tells now and on every change whether an import can be undone. */
  onImportUndoable?(listener: (undoable: boolean) => void): () => void;
  /** Puts back the state the last import replaced. */
  undoImport?(): Promise<Answer>;
  /** History pages, past searches and Google's suggestions for the query; rejects with an AbortError when `signal` aborts. */
  suggest?(query: string, options: { google: boolean; signal: AbortSignal }): Promise<Remote>;
  currentWindowId?: number;
  mode: 'app' | 'newtab';
}
