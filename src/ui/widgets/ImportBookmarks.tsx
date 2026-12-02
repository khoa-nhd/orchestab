import { FileUp } from 'lucide-react';
import { useRef } from 'react';
import { MAX_BOOKMARKS, parseBookmarks } from '../../core/bookmarks';
import type { Id } from '../../core/types';
import { useToast } from '../Toasts';
import { useDispatch } from '../useHost';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html'); // runs and loads nothing

async function read(file: File): Promise<ReturnType<typeof parseBookmarks>> {
  if (file.size > MAX_BOOKMARKS) return [];
  try {
    return parseBookmarks(await file.text(), parse);
  } catch {
    return [];
  }
}

/** Makes a links widget of every folder in a file of exported bookmarks. */
export function ImportBookmarks({ workspaceId, link = false }: { workspaceId: Id; /** As a link in a sentence. */ link?: boolean }) {
  const dispatch = useDispatch();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const load = async (file: File | undefined) => {
    if (!file) return;
    const folders = await read(file);
    if (folders.length > 0) void dispatch({ type: 'importBookmarks', workspaceId, folders });
    else toast('That file has no bookmarks');
  };
  return (
    <>
      <button className={link ? 'link-button' : 'button quiet'} onClick={() => input.current!.click()}>
        {!link && <FileUp size={14} aria-hidden="true" />}Import bookmarks
      </button>
      <input
        ref={input} type="file" accept=".html,.htm,text/html" hidden
        onChange={(e) => {
          void load(e.target.files?.[0]);
          e.target.value = ''; // the same file may be chosen again
        }}
      />
    </>
  );
}
