import { Download, RotateCcw, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { parseBackup, serializeBackup } from '../../core/schema';
import type { AppState, Backup as BackupFile } from '../../core/types';
import { wallpaperStore } from '../../host/wallpaperStore';
import { useToast } from '../Toasts';
import { useAppState, useDispatch, useHost } from '../useHost';
import { useDrafts } from '../widgets/Drafts';
import { ImportBookmarks } from '../widgets/ImportBookmarks';
import { fromDataUrl, refusePicture, toDataUrl } from './picture';

const MAX_BACKUP = 64 * 1024 * 1024;

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** "2 workspaces, 1 group, 2 tabs, 1 in Inactive and 1 widget" */
export function contentsOf(s: AppState): string {
  const tabs = Object.values(s.tabs);
  const inactive = tabs.filter((t) => t.status === 'inactive').length;
  const parts = [
    count(s.workspaceOrder.length, 'workspace'), count(Object.values(s.groups).filter((g) => g.kind === 'normal').length, 'group'),
    count(tabs.length - inactive, 'tab'), `${inactive} in Inactive`, count(Object.keys(s.widgets).length, 'widget'),
  ];
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

function today(): string {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Whether the last import can be undone, as the host tells it. */
function useImportUndoable(): boolean {
  const host = useHost();
  const [undoable, setUndoable] = useState(false);
  useEffect(() => host.onImportUndoable?.(setUndoable), [host]);
  return undoable;
}

export function Backup() {
  const host = useHost();
  const state = useAppState();
  const dispatch = useDispatch();
  const toast = useToast();
  const drafts = useDrafts();
  const undoable = useImportUndoable();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<{ backup: BackupFile; notes: string[] }>();

  const exportBackup = async () => {
    await drafts.saved();
    const state = host.getState();
    // What is typed is in the file even if the engine has not answered yet.
    const widgets = Object.fromEntries(Object.entries(state.widgets).map(([id, w]) => [id, drafts.latest(w)]));
    const { settings } = state;
    let picture: string | undefined;
    if (settings.wallpaper.kind === 'image') {
      const blob = await wallpaperStore.get().catch(() => null);
      if (blob) picture = await toDataUrl(blob);
    }
    download(serializeBackup({ ...state, widgets }, picture), `orchestab-backup-${today()}.json`);
  };

  const read = async (file: File | undefined) => {
    if (!file) return;
    setPending(undefined);
    setError(undefined);
    if (file.size > MAX_BACKUP) return setError('The file is larger than 64 MB.');
    let text: string;
    try {
      text = await file.text();
    } catch {
      return setError('The backup file could not be read.');
    }
    const parsed = parseBackup(text);
    if (parsed.ok) setPending({ backup: parsed.backup, notes: parsed.notes ?? [] });
    else setError(parsed.error);
  };

  const replace = async (backup: BackupFile) => {
    setPending(undefined);
    await drafts.saved(); // what is typed belongs to the state that is replaced, and comes back with Undo import
    if (!await dispatch({ type: 'replaceState', state: backup.state })) return;
    try {
      await wallpaperStore.keepForUndo();
      const picture = backup.wallpaper === undefined ? undefined : fromDataUrl(backup.wallpaper);
      if (picture && !await refusePicture(picture)) {
        await wallpaperStore.set(picture);
      } else if (backup.state.settings.wallpaper.kind === 'image') {
        await wallpaperStore.clear(); // not the picture of the state that was replaced
        toast(backup.wallpaper === undefined
          ? 'The backup has no wallpaper picture, so none is shown'
          : 'The wallpaper picture in the backup could not be read, so none is shown');
      }
    } catch {
      toast('The wallpaper could not be saved');
    }
    toast('Backup imported');
  };

  const undoImport = async () => {
    const answer = await host.undoImport?.();
    if (!answer) return;
    answer.notices.forEach(toast);
    if (!answer.refused) await wallpaperStore.restoreKept().catch(() => toast('The wallpaper could not be put back'));
  };

  return (
    <>
      <p className="setting-help">A backup holds your workspaces, groups, tabs, widgets, settings and wallpaper. Open tabs come back as tiles.</p>
      <div className="setting-actions">
        <button className="button" onClick={() => void exportBackup()}><Download size={14} aria-hidden="true" />Export backup</button>
        <button className="button" onClick={() => input.current!.click()}><Upload size={14} aria-hidden="true" />Import backup</button>
        <input
          ref={input} type="file" hidden aria-label="Backup file" accept=".json,application/json"
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {undoable && (
          <button className="button" onClick={() => void undoImport()}><RotateCcw size={14} aria-hidden="true" />Undo import</button>
        )}
      </div>
      {error && <p role="alert" className="setting-error">{error}</p>}
      {pending && (
        <div className="confirm">
          <p>{`This backup has ${contentsOf(pending.backup.state)}. It replaces everything here.`}</p>
          {pending.notes.length > 0 && <p className="setting-help">{pending.notes.join(' ')}</p>}
          <div className="setting-actions">
            <button className="button" onClick={() => setPending(undefined)}>Cancel</button>
            <button className="button accent" onClick={() => void replace(pending.backup)}>Replace</button>
          </div>
        </div>
      )}
      <div className="setting-actions">
        <ImportBookmarks workspaceId={state.activeWorkspaceId} />
      </div>
    </>
  );
}
