import { idbFolderStore, type FolderStore } from './idb';

export type FolderState =
  | { status: 'unsupported' }
  | { status: 'none' }
  | { status: 'needs-permission'; name: string }
  | { status: 'ready'; handle: FileSystemDirectoryHandle };

let store: FolderStore = idbFolderStore;

/** Подмена хранилища ручки — для тестов и e2e. */
export function setFolderStore(next: FolderStore): void {
  store = next;
}

const supported = (): boolean => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

async function stateOf(handle: FileSystemDirectoryHandle | undefined): Promise<FolderState> {
  if (!handle) return { status: 'none' };
  const permission = await handle.queryPermission({ mode: 'readwrite' });
  return permission === 'granted' ? { status: 'ready', handle } : { status: 'needs-permission', name: handle.name };
}

export async function getFolderState(): Promise<FolderState> {
  if (!supported() && !import.meta.env.DEV) return { status: 'unsupported' };
  try {
    return await stateOf(await store.get());
  } catch {
    return { status: 'none' };
  }
}

export async function pickFolder(): Promise<FolderState> {
  if (!supported()) return { status: 'unsupported' };
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await (window.showDirectoryPicker as NonNullable<Window['showDirectoryPicker']>)({ mode: 'readwrite' });
  } catch {
    return getFolderState(); // окно закрыли без выбора
  }
  await store.set(handle);
  return stateOf(handle);
}

/** Вызывать из клика: без жеста браузер разрешение не спросит. */
export async function grantAccess(): Promise<FolderState> {
  const handle = await store.get();
  if (!handle) return { status: 'none' };
  const permission = await handle.requestPermission({ mode: 'readwrite' });
  return permission === 'granted' ? { status: 'ready', handle } : { status: 'needs-permission', name: handle.name };
}

export async function forgetFolder(): Promise<void> {
  await store.clear();
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  window.__svoyakUseFolder = async (handle) => {
    await store.set(handle);
  };
}
