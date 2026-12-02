import {
  Archive, ArrowRightLeft, ChevronsDownUp, FolderPlus, Globe, History, Moon, Plus, Search, Settings, Star, Undo2, type LucideIcon,
} from 'lucide-react';
import type { SearchResult } from '../../core/search';
import type { AppState } from '../../core/types';
import { Favicon } from '../Favicon';
import './search.css';

const ICONS: Record<string, LucideIcon> = {
  'command:settings': Settings, 'command:frequent': Star, 'command:newGroup': FolderPlus, 'command:newWorkspace': Plus,
  'command:collapseAll': ChevronsDownUp, 'command:sleep': Moon, 'command:stash': Archive, 'command:undo': Undo2, web: Globe,
};

const tabOf = (state: AppState, { command }: SearchResult) => (command.type === 'openTab' ? state.tabs[command.tabId] : undefined);

function isSleeping(state: AppState, result: SearchResult): boolean {
  const status = tabOf(state, result)?.status;
  return status === 'asleep' || status === 'ghost';
}

function ResultIcon({ result }: { result: SearchResult }) {
  if (result.url !== undefined) return <Favicon url={result.url} title={result.title} large={false} />;
  const Icon = result.kind === 'suggestion' ? Search : result.kind === 'pastSearch' ? History : ICONS[result.id] ?? ArrowRightLeft; // to another workspace
  return <span className="palette-icon"><Icon size={16} aria-hidden="true" /></span>;
}

/** One result in a list of them: icon, title, where it is, and whether it is an open tab to switch to or asleep. */
export function ResultRow({ result, state, selected, id, onPick, onHover }: {
  result: SearchResult; state: AppState; selected: boolean; id: string; onPick: () => void;
  onHover: (e: { clientX: number; clientY: number }) => void;
}) {
  return (
    <li id={id} className="palette-option" role="option" aria-selected={selected} onPointerMove={onHover} onClick={onPick}>
      <ResultIcon result={result} />
      <span className="palette-title">{result.title}</span>
      <span className="palette-subtitle">{result.subtitle}</span>
      {result.switchTab && <span className="result-chip">Switch to this tab</span>}
      {isSleeping(state, result) && (
        <span className="tile-mark" role="img" aria-label="Sleeping"><Moon size={12} aria-hidden="true" /></span>
      )}
    </li>
  );
}
