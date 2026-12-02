/** The wallpaper picture, in IndexedDB: too large for the state. Every page of the same origin shares it. */
export interface WallpaperStore {
  get(): Promise<Blob | null>;
  set(b: Blob): Promise<void>;
  clear(): Promise<void>;
  /** Tells of a change made by any page, this one too. */
  subscribe(listener: () => void): () => void;
  /** Keeps a copy of the picture, or of there being none, for Undo import. Replaces an older copy. */
  keepForUndo(): Promise<void>;
  /** Puts the kept copy back and forgets it; nothing when none is kept. */
  restoreKept(): Promise<void>;
}

const DB = 'orchestab';
const STORE = 'wallpaper';
const KEY = 'image';
const KEPT = 'beforeImport'; // a Blob, or NONE
const NONE = 'none';
const CHANNEL = 'orchestab-wallpaper';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB could not be opened'));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB refused it'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB refused it'));
    });
  } finally {
    db.close();
  }
}

function createWallpaperStore(): WallpaperStore {
  const local = new Set<() => void>();
  const tell = () => {
    for (const listener of [...local]) listener();
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage('changed');
    channel.close();
  };
  return {
    get: async () => {
      const found = await run<unknown>('readonly', (s) => s.get(KEY));
      return found instanceof Blob ? found : null;
    },
    set: async (b) => {
      await run('readwrite', (s) => s.put(b, KEY));
      tell();
    },
    clear: async () => {
      await run('readwrite', (s) => s.delete(KEY));
      tell();
    },
    keepForUndo: async () => {
      const found = await run<unknown>('readonly', (s) => s.get(KEY));
      await run('readwrite', (s) => s.put(found instanceof Blob ? found : NONE, KEPT));
    },
    restoreKept: async () => {
      const kept = await run<unknown>('readonly', (s) => s.get(KEPT));
      if (kept === undefined) return;
      await run('readwrite', (s) => {
        if (kept instanceof Blob) s.put(kept, KEY);
        else s.delete(KEY);
        return s.delete(KEPT);
      });
      tell();
    },
    subscribe: (listener) => {
      local.add(listener);
      const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(CHANNEL);
      if (channel) channel.onmessage = () => listener();
      return () => {
        local.delete(listener);
        channel?.close();
      };
    },
  };
}

export const wallpaperStore: WallpaperStore = createWallpaperStore();
