import { useCallback, useRef, useState } from 'react';
import { summarizePack, type GameRecipe, type LocalMediaFile, type Pack, type PackSummary } from '@svoyak/shared';
import { cloudPackCache, type PackLoader } from '../../net/gameApi.js';
import { useLibrary } from '../../library/useLibrary.js';
import { grantAccess } from '../../local/folder.js';
import { mediaSizeKey, neededLocalMedia } from '../../local/gameMedia.js';
import { listLocalMedia, readLocalPack } from '../../local/localPacks.js';
import { readPackFile } from '../../local/unpack.js';
import type { MemoryFiles, UploadSource } from '../../local/useUploads.js';

/** Пак из «Открыть файл пака»: только для этой игры, живёт в памяти вкладки. */
interface OpenedPack {
  pack: Pack;
  summary: PackSummary;
  files: Map<string, Uint8Array>;
}

/** Что уходит на сервер вместе с рецептом и откуда потом заливать медиа. */
export interface LocalGamePlan {
  localPacks: Pack[];
  localMedia: LocalMediaFile[];
  /** Файлы больше 50 МБ — в игре не покажутся. */
  oversized: string[];
  sources: UploadSource[];
  root: FileSystemDirectoryHandle | null;
  memory: MemoryFiles;
}

/**
 * Паки для новой игры: облачные, из папки на устройстве и открытые из файла.
 * Пак с одним id в нескольких местах берётся один — открытый файл, потом
 * папка, потом облако (сервер так же предпочитает присланные ему паки).
 */
export function useSetupPacks() {
  const library = useLibrary();
  const [opened, setOpened] = useState<OpenedPack[]>([]);
  const root = library.folder.status === 'ready' && !library.folderError ? library.folder.handle : null;

  const packs: PackSummary[] = opened.map((item) => item.summary);
  const localIds = new Set(opened.map((item) => item.pack.id));
  const folders = new Map<string, string>();
  for (const entry of library.entries) {
    if ('summary' in entry && entry.ref.location === 'local' && root && entry.ref.folder && !localIds.has(entry.ref.id)) {
      folders.set(entry.ref.id, entry.ref.folder);
    }
  }
  for (const id of folders.keys()) localIds.add(id);
  // Порядок списка библиотеки сохраняем; облачный двойник локального пака не показываем.
  for (const entry of library.entries) {
    if (!('summary' in entry)) continue;
    const local = entry.ref.location === 'local' && folders.get(entry.ref.id) === entry.ref.folder;
    const cloud = entry.ref.location === 'cloud' && !localIds.has(entry.ref.id);
    if (local || cloud) packs.push(entry.summary);
  }

  // Загрузчик постоянный на всё время экрана — иначе состав пересобирался бы
  // от каждого обновления списка. Свежие источники он берёт из ref.
  const sources = useRef({ opened, folders, root });
  sources.current = { opened, folders, root };
  const cloud = useRef<PackLoader | null>(null);
  const localCache = useRef(new Map<string, Promise<Pack>>());

  const loadPack = useCallback<PackLoader>((id) => {
    const current = sources.current;
    const file = current.opened.find((item) => item.pack.id === id);
    if (file) return Promise.resolve(file.pack);
    const folder = current.folders.get(id);
    if (folder && current.root) {
      const key = `${folder}:${id}`;
      let pending = localCache.current.get(key);
      if (!pending) {
        pending = readLocalPack(current.root, folder);
        localCache.current.set(key, pending);
        pending.catch(() => localCache.current.delete(key));
      }
      return pending;
    }
    cloud.current ??= cloudPackCache();
    return cloud.current(id);
  }, []);

  /** Открывает .svoyak/.siq для этой игры. Возвращает id пака. */
  const openFile = async (file: File): Promise<string> => {
    const { pack, media } = await readPackFile(file.name, new Uint8Array(await file.arrayBuffer()));
    const next: OpenedPack = {
      pack,
      summary: summarizePack(pack),
      files: new Map(media.map((item) => [item.name, item.bytes])),
    };
    setOpened((current) => [next, ...current.filter((item) => item.pack.id !== pack.id)]);
    return pack.id;
  };

  const grantFolder = async (): Promise<void> => {
    await grantAccess();
    await library.refresh();
  };

  /** Локальные паки рецепта, их медиа для игры и откуда их заливать. null — паков с устройства в игре нет. */
  const planLocal = useCallback(async (recipe: GameRecipe): Promise<LocalGamePlan | null> => {
    const current = sources.current;
    const ids = [...new Set([...recipe.rounds.flat(), ...recipe.final].map((ref) => ref.packId))].filter(
      (id) => current.opened.some((item) => item.pack.id === id) || current.folders.has(id),
    );
    if (ids.length === 0) return null;

    const localPacks: Pack[] = [];
    const sizes = new Map<string, number>();
    const planSources: UploadSource[] = [];
    const memory: MemoryFiles = new Map();
    for (const id of ids) {
      const pack = await loadPack(id);
      localPacks.push(pack);
      const file = current.opened.find((item) => item.pack.id === id);
      if (file) {
        for (const [name, bytes] of file.files) sizes.set(mediaSizeKey(id, name), bytes.byteLength);
        memory.set(id, file.files);
        planSources.push({ packId: id, title: pack.title });
        continue;
      }
      const folder = current.folders.get(id) as string;
      for (const item of await listLocalMedia(current.root as FileSystemDirectoryHandle, folder)) {
        sizes.set(mediaSizeKey(id, item.name), item.bytes);
      }
      planSources.push({ packId: id, folder, title: pack.title });
    }
    const { files, oversized } = neededLocalMedia(recipe, localPacks, sizes);
    return { localPacks, localMedia: files, oversized, sources: planSources, root: current.root, memory };
  }, [loadPack]);

  return {
    /** null — список ещё грузится. */
    packs: library.loading ? null : packs,
    localIds,
    loadPack,
    openFile,
    planLocal,
    grantFolder,
    folder: library.folder,
    folderError: library.folderError,
    cloudError: library.cloudError,
  };
}
