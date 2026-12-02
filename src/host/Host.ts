import type { Answer, AppState, Command } from '../core/types';

/** What the interface knows about where it runs. */
export interface Host {
  capabilities: { sleep: boolean; liveTabs: boolean; chromeGroups: boolean; newTabOverride: boolean };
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
  currentWindowId?: number;
  mode: 'app' | 'newtab';
}
