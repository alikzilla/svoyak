/** Одна ручка папки в IndexedDB. Ручки нельзя положить в localStorage — только сюда. */

export interface FolderStore {
  get(): Promise<FileSystemDirectoryHandle | undefined>;
  set(handle: FileSystemDirectoryHandle): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'svoyak';
const STORE = 'handles';
const KEY = 'library-folder';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export const idbFolderStore: FolderStore = {
  get: () => run<FileSystemDirectoryHandle | undefined>('readonly', (store) => store.get(KEY)),
  set: async (handle) => void (await run('readwrite', (store) => store.put(handle, KEY))),
  clear: async () => void (await run('readwrite', (store) => store.delete(KEY))),
};
