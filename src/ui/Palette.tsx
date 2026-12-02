import {
  Archive, ArrowRightLeft, ChevronsDownUp, FolderPlus, Globe, Moon, Plus, Search, Settings, Star, Undo2, type LucideIcon,
} from 'lucide-react';
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { allCollapsed } from '../core/commands/board';
import { search, type SearchResult } from '../core/search';
import type { AppState } from '../core/types';
import { useDragStore } from './dnd/dragStore';
import { Favicon } from './Favicon';
import { isOverlayOpen } from './shortcuts';
import { useAppState, useDispatch, useHost, useStashWorkspace } from './useHost';
import { useUi } from './useUi';

const ICONS: Record<string, LucideIcon> = {
  'command:settings': Settings, 'command:frequent': Star, 'command:newGroup': FolderPlus, 'command:newWorkspace': Plus,
  'command:collapseAll': ChevronsDownUp, 'command:sleep': Moon, 'command:stash': Archive, 'command:undo': Undo2, web: Globe,
};
const HEADINGS: Partial<Record<SearchResult['kind'], string>> = { tab: 'Recent', command: 'Commands' }; // without a query

/** Ctrl+K and what it opens: a field that finds everything. */
export function Palette() {
  const { paletteOpen, setPaletteOpen } = useUi();
  const drag = useDragStore();
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      e.preventDefault(); // Chrome's own would leave the page
      if (e.repeat || drag.item || (!paletteOpen && isOverlayOpen())) return;
      setPaletteOpen(!paletteOpen);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, setPaletteOpen, drag]);
  return paletteOpen ? <OpenPalette close={() => setPaletteOpen(false)} /> : null;
}

function OpenPalette({ close }: { close: () => void }) {
  const host = useHost();
  const state = useAppState();
  const dispatch = useDispatch();
  const stashWorkspace = useStashWorkspace();
  const ui = useUi();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [marked, setMarked] = useState<string | null>(null); // a result's id; null: the first
  const results = useMemo(() => search(state, query, 50, host.capabilities), [state, query, host]);
  const at = Math.max(0, results.findIndex((r) => r.id === marked));
  const optionId = (index: number) => `${id}-${index}`;

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    input.current!.focus();
    return () => {
      // What it was opened from may have closed meanwhile.
      const back = opener?.isConnected ? opener : document.querySelector<HTMLElement>('[data-search]');
      back?.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    list.current!.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [at, query]);

  const run = ({ command }: SearchResult) => {
    close();
    if (command.type === 'stashWorkspace') {
      void stashWorkspace(command.id);
      return;
    }
    if (command.type !== 'ui') {
      void dispatch(command);
      return;
    }
    const workspaceId = state.activeWorkspaceId;
    switch (command.action) {
      case 'settings': return ui.setSettingsOpen(true);
      case 'frequent': return ui.setFrequentOpen(!ui.frequentOpen);
      case 'newGroup': return ui.createGroup(workspaceId);
      case 'newWorkspace': return ui.setAddingWorkspace(true);
      case 'collapseAll':
        void dispatch({ type: 'setAllCollapsed', workspaceId, board: 'tabs', collapsed: !allCollapsed(state, workspaceId) });
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return; // an input method is still at work
    const mark = (index: number) => setMarked(results[(index + results.length) % results.length]!.id);
    switch (e.key) {
      case 'ArrowDown': mark(at + 1); break;
      case 'ArrowUp': mark(at - 1); break;
      case 'Enter': if (!e.shiftKey && !e.repeat) run(results[at]!); break; // a held Enter from before it opened
      case 'Escape': close(); break;
      case 'Tab': break; // the focus stays
      default: return;
    }
    e.preventDefault();
  };

  return createPortal(
    <div className="backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div
        className="palette" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={onKeyDown}
        onMouseDown={(e) => { if (e.target !== input.current) e.preventDefault(); }}
      >
        <div className="palette-field">
          <Search size={16} aria-hidden="true" />
          <input
            ref={input} role="combobox" aria-label="Search" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
            aria-activedescendant={optionId(at)} placeholder="Search tabs, links and commands" spellCheck={false} autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMarked(null);
            }}
          />
        </div>
        <ul ref={list} id={`${id}-list`} className="palette-list" role="listbox" aria-label="Results">
          {results.map((result, index) => {
            const heading = query.trim() === '' && result.kind !== results[index - 1]?.kind && HEADINGS[result.kind];
            return (
              <Fragment key={result.id}>
                {heading && <li className="palette-heading" role="presentation">{heading}</li>}
                <li
                  id={optionId(index)} className="palette-option" role="option" aria-selected={index === at}
                  onPointerMove={() => { if (index !== at) setMarked(result.id); }} onClick={() => run(result)}
                >
                  <ResultIcon result={result} state={state} />
                  <span className="palette-title">{result.title}</span>
                  <span className="palette-subtitle">{result.subtitle}</span>
                  {isSleeping(state, result) && (
                    <span className="tile-mark" role="img" aria-label="Sleeping"><Moon size={12} aria-hidden="true" /></span>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

const tabOf = (state: AppState, { command }: SearchResult) => (command.type === 'openTab' ? state.tabs[command.tabId] : undefined);

function isSleeping(state: AppState, result: SearchResult): boolean {
  const status = tabOf(state, result)?.status;
  return status === 'asleep' || status === 'ghost';
}

function ResultIcon({ result, state }: { result: SearchResult; state: AppState }) {
  const url = result.kind === 'link' && result.command.type === 'openUrl' ? result.command.url : tabOf(state, result)?.url;
  if (url !== undefined) return <Favicon url={url} title={result.title} large={false} />;
  const Icon = ICONS[result.id] ?? ArrowRightLeft; // to another workspace
  return <span className="palette-icon"><Icon size={16} aria-hidden="true" /></span>;
}
