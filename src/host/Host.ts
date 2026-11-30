import type { AppState, Command } from '../core/types';

/** What the interface knows about where it runs. */
export interface Host {
  capabilities: { sleep: boolean; liveTabs: boolean; chromeGroups: boolean; newTabOverride: boolean };
  getState(): AppState; // once `ready` has resolved
  subscribe(listener: () => void): () => void;
  ready: Promise<void>;
  dispatch(command: Command): Promise<{ notices: string[] }>;
  faviconUrl(url: string, size: number): string;
  currentWindowId?: number;
  mode: 'app' | 'newtab';
}
