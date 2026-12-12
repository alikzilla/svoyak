import { useCallback, useEffect, useRef, useState } from 'react';
import type { PackSummary } from '@svoyak/shared';
import { listPacks } from '../editor/api.js';
import { getFolderState, type FolderState } from '../local/folder.js';
import { listLocalPacks } from '../local/localPacks.js';
import type { PackRef } from './packStore.js';

export type LibraryEntry = { ref: PackRef; summary: PackSummary } | { ref: PackRef; broken: string };

const message = (cause: unknown, fallback: string): string => (cause instanceof Error ? cause.message : fallback);

/** Общий список паков: облачные (☁) из `GET /api/packs` и локальные (💻) из папки на диске. */
export function useLibrary(): {
  folder: FolderState;
  entries: LibraryEntry[];
  archives: string[];
  refresh(): Promise<void>;
  /** Пока не пришёл первый ответ. */
  loading: boolean;
  cloudError: string | null;
  /** Папка запомнена, но прочитать её не вышло (удалили, переименовали, отняли доступ). */
  folderError: string | null;
} {
  const [folder, setFolder] = useState<FolderState>({ status: 'none' });
  const [cloud, setCloud] = useState<LibraryEntry[]>([]);
  const [local, setLocal] = useState<LibraryEntry[]>([]);
  const [archives, setArchives] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const alive = useRef(true);

  const loadCloud = async (): Promise<void> => {
    try {
      const packs = await listPacks();
      if (!alive.current) return;
      setCloud(packs.map((summary) => ({ ref: { location: 'cloud', id: summary.id }, summary })));
      setCloudError(null);
    } catch (cause) {
      if (!alive.current) return;
      setCloud([]);
      setCloudError(message(cause, 'Не удалось загрузить паки'));
    }
  };

  const loadLocal = async (): Promise<void> => {
    const state = await getFolderState();
    if (!alive.current) return;
    setFolder(state);
    if (state.status !== 'ready') {
      setLocal([]);
      setArchives([]);
      setFolderError(null);
      return;
    }
    try {
      const listed = await listLocalPacks(state.handle);
      if (!alive.current) return;
      setLocal(
        listed.packs.map((entry): LibraryEntry => {
          if (entry.status === 'ok') {
            return { ref: { location: 'local', id: entry.pack.id, folder: entry.folder }, summary: entry.summary };
          }
          return { ref: { location: 'local', id: '', folder: entry.folder }, broken: entry.reason };
        }),
      );
      setArchives(listed.archives.sort((a, b) => a.localeCompare(b, 'ru')));
      setFolderError(null);
    } catch (cause) {
      if (!alive.current) return;
      setLocal([]);
      setArchives([]);
      const gone = cause instanceof Error && cause.name === 'NotFoundError';
      setFolderError(
        gone
          ? `Папки «${state.handle.name}» больше нет — возможно, её удалили или переименовали.`
          : `Не удалось прочитать папку «${state.handle.name}»: ${message(cause, 'ошибка')}`,
      );
    }
  };

  const refresh = useCallback(async (): Promise<void> => {
    await Promise.all([loadCloud(), loadLocal()]);
    if (alive.current) setLoading(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  // Сначала пригодные паки, свежие сверху; сломанные — в конце, но не прячем.
  const entries = [...cloud, ...local].sort((a, b) => {
    if (!('summary' in a) || !('summary' in b)) return Number('summary' in b) - Number('summary' in a);
    return b.summary.updatedAt - a.summary.updatedAt;
  });

  return { folder, entries, archives, refresh, loading, cloudError, folderError };
}
