import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { UploadTarget } from '@svoyak/shared';
import { getFolderState, grantAccess } from './folder.js';
import { readLocalMedia } from './localPacks.js';
import { readPackFile } from './unpack.js';
import { RoomGoneError, boardSrc, mediaTypeFor, runUploads, type UploadStatus } from './uploader.js';

/** Откуда брать файлы пака: папка внутри библиотеки или файл, открытый в этой вкладке. */
export interface UploadSource {
  packId: string;
  /** Нет — пак открыт из файла («Открыть файл пака») и живёт только в памяти вкладки. */
  folder?: string;
  /** Чтобы попросить открыть файл снова, назвав пак. */
  title?: string;
}

/** Что помним о заливке комнаты между перезагрузками страницы ведущего. */
export interface UploadRecord {
  code: string;
  uploads: UploadTarget[];
  sources: UploadSource[];
}

/** Файлы паков, открытых из файла: имя в `media/` → байты. */
export type MemoryFiles = Map<string, Map<string, Uint8Array>>;

export type UploadPhase = 'idle' | 'checking' | 'waiting' | 'running' | 'finished' | 'stopped' | 'error';

export interface UploadNeeds {
  /** Папка запомнена, но браузер снова спрашивает разрешение (имя папки). */
  permission: string | null;
  /** Папку с паками в этом браузере не найти. */
  noFolder: boolean;
  /** Паки из файла — открыть их снова. */
  files: UploadSource[];
}

export interface UploadsState {
  /** Комната, к которой относится состояние. */
  code: string | null;
  /** В игре есть паки с устройства (тогда состав в лобби не меняется). */
  local: boolean;
  status: UploadStatus | null;
  phase: UploadPhase;
  needs: UploadNeeds | null;
  /** Почему остановились или что пошло не так. */
  message: string | null;
  /** Что заливаем — чтобы назвать файл его исходным именем. */
  targets: UploadTarget[];
  /** Названия паков по id. */
  titles: Map<string, string>;
}

const IDLE: UploadsState = {
  code: null,
  local: false,
  status: null,
  phase: 'idle',
  needs: null,
  message: null,
  targets: [],
  titles: new Map(),
};

const titlesOf = (current: UploadRecord): Map<string, string> =>
  new Map(current.sources.map((source) => [source.packId, source.title ?? source.packId]));
const PREFIX = 'svoyak:uploads:';
const ROOM_GONE = 'Комната уже закрыта';

/* ── Состояние живёт в модуле, а не в компоненте: переход по разделам сайта
      не должен обрывать заливку — только закрытие комнаты. ─────────────── */

let state: UploadsState = IDLE;
const listeners = new Set<() => void>();
let record: UploadRecord | null = null;
let root: FileSystemDirectoryHandle | null = null;
let memory: MemoryFiles = new Map();
let already = new Set<string>();
let controller: AbortController | null = null;

function set(patch: Partial<UploadsState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const getState = (): UploadsState => state;

/* ── localStorage ───────────────────────────────────────────────────────── */

function saveRecord(next: UploadRecord): void {
  try {
    localStorage.setItem(PREFIX + next.code, JSON.stringify(next));
  } catch {
    // приватный режим — после перезагрузки докачать не выйдет, но игра идёт
  }
}

function loadRecord(code: string): UploadRecord | null {
  try {
    const raw = localStorage.getItem(PREFIX + code);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UploadRecord>;
    if (parsed.code !== code || !Array.isArray(parsed.uploads) || !Array.isArray(parsed.sources)) return null;
    return { code, uploads: parsed.uploads, sources: parsed.sources };
  } catch {
    return null;
  }
}

/** Забывает заливки всех комнат, кроме `keep`. */
function pruneRecords(keep: string | null): void {
  try {
    const stale: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(PREFIX) && key !== PREFIX + keep) stale.push(key);
    }
    for (const key of stale) localStorage.removeItem(key);
  } catch {
    // нечего чистить
  }
}

/* ── Сеть ───────────────────────────────────────────────────────────────── */

async function errorText(response: Response, fallback: string): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
    ? body.error
    : fallback;
}

async function putUpload(url: string, blob: Blob): Promise<void> {
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': blob.type || 'application/octet-stream' },
    body: blob,
  });
  if (response.status === 410) throw new RoomGoneError(await errorText(response, ROOM_GONE));
  if (!response.ok) throw new Error(await errorText(response, `Ошибка ${response.status}`));
}

/** Пространство из адреса заливки `/api/uploads/<space>/<file>`. */
const spaceOf = (url: string): string => url.split('/')[3] ?? '';

/** Что уже лежит в облаке. null — пространства нет: комнату закрыли. */
async function fetchAlready(uploads: UploadTarget[]): Promise<Set<string> | null> {
  const found = new Set<string>();
  for (const space of new Set(uploads.map((target) => spaceOf(target.url)))) {
    const response = await fetch(`/api/uploads/${space}`);
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw new Error(await errorText(response, `Ошибка ${response.status}`));
    const body = (await response.json()) as { files?: unknown };
    for (const file of Array.isArray(body.files) ? body.files : []) {
      if (typeof file === 'string') found.add(`/api/uploads/${space}/${file}`);
    }
  }
  return found;
}

/* ── Заливка ────────────────────────────────────────────────────────────── */

function statusFor(current: UploadRecord, done: Set<string>): UploadStatus {
  const left = current.uploads.filter((target) => !done.has(target.url));
  return {
    total: current.uploads.length,
    done: current.uploads.length - left.length,
    failed: [],
    pending: new Set(left.map((target) => boardSrc(target.url))),
  };
}

async function readTarget(sources: Map<string, UploadSource>, target: UploadTarget): Promise<Blob | null> {
  const source = sources.get(target.packId);
  if (source?.folder) {
    if (!root) return null;
    const file = await readLocalMedia(root, source.folder, `media/${target.file}`);
    return file && file.slice(0, file.size, mediaTypeFor(target.file, file.type));
  }
  const bytes = memory.get(target.packId)?.get(target.file);
  return bytes ? new Blob([bytes as BlobPart], { type: mediaTypeFor(target.file, '') }) : null;
}

function stop(message: string): void {
  if (record) pruneRecords(null);
  record = null;
  controller?.abort();
  controller = null;
  set({
    phase: 'stopped',
    message,
    needs: null,
    status: state.status && { ...state.status, pending: new Set() },
  });
}

async function run(): Promise<void> {
  const current = record;
  if (!current) return;
  controller?.abort();
  const own = new AbortController();
  controller = own;
  set({ phase: 'running', needs: null, message: null });
  const sources = new Map(current.sources.map((source) => [source.packId, source]));
  const result = await runUploads(current.uploads, (target) => readTarget(sources, target), {
    concurrency: 3,
    already,
    put: putUpload,
    onProgress: (status) => {
      if (controller === own) set({ status });
    },
    signal: own.signal,
  });
  if (controller !== own) return;
  controller = null;
  if (result.stopped !== undefined) {
    stop(result.stopped);
    return;
  }
  for (const target of current.uploads) {
    if (!result.failed.includes(target.url) && !result.pending.has(boardSrc(target.url))) already.add(target.url);
  }
  set({ phase: 'finished', status: result });
}

/** Чего не хватает, чтобы дочитать оставшиеся файлы. null — всё на месте. */
async function needsFor(current: UploadRecord): Promise<UploadNeeds | null> {
  const left = new Set(current.uploads.filter((target) => !already.has(target.url)).map((target) => target.packId));
  const sources = current.sources.filter((source) => left.has(source.packId));
  let permission: string | null = null;
  let noFolder = false;
  if (!root && sources.some((source) => source.folder)) {
    const folder = await getFolderState();
    if (folder.status === 'ready') root = folder.handle;
    else if (folder.status === 'needs-permission') permission = folder.name;
    else noFolder = true;
  }
  const files = sources.filter((source) => !source.folder && !memory.has(source.packId));
  return permission !== null || noFolder || files.length > 0 ? { permission, noFolder, files } : null;
}

/** Узнаёт, что уже залито, и докачивает остальное — или спрашивает, где взять файлы. */
async function prepare(): Promise<void> {
  const current = record;
  if (!current) return;
  controller?.abort();
  controller = null;
  set({ phase: 'checking', message: null, needs: null });
  let found: Set<string> | null;
  try {
    found = await fetchAlready(current.uploads);
  } catch (cause) {
    if (record !== current) return;
    set({
      phase: 'error',
      message: cause instanceof Error ? cause.message : 'Нет связи с сервером',
    });
    return;
  }
  if (record !== current) return;
  if (found === null) {
    stop(ROOM_GONE);
    return;
  }
  already = found;
  set({ status: statusFor(current, already) });
  if (current.uploads.every((target) => already.has(target.url))) {
    set({ phase: 'finished' });
    return;
  }
  const needs = await needsFor(current);
  if (record !== current) return;
  if (needs) set({ phase: 'waiting', needs });
  else void run();
}

async function continueIfReady(): Promise<void> {
  const current = record;
  if (!current) return;
  const needs = await needsFor(current);
  if (record !== current) return;
  if (needs) set({ phase: 'waiting', needs });
  else void run();
}

/* ── Наружу ─────────────────────────────────────────────────────────────── */

/** Сразу после создания комнаты: запомнить и начать заливку. */
export function startUploads(input: {
  code: string;
  uploads: UploadTarget[];
  sources: UploadSource[];
  root: FileSystemDirectoryHandle | null;
  memory: MemoryFiles;
}): void {
  controller?.abort();
  controller = null;
  record = { code: input.code, uploads: input.uploads, sources: input.sources };
  root = input.root;
  memory = input.memory;
  already = new Set();
  pruneRecords(input.code);
  saveRecord(record);
  set({
    code: input.code,
    local: true,
    status: statusFor(record, already),
    phase: 'running',
    needs: null,
    message: null,
    targets: record.uploads,
    titles: titlesOf(record),
  });
  if (input.uploads.length === 0) set({ phase: 'finished' });
  else void run();
}

/** Ведущий вернулся в комнату (перезагрузил страницу): докачать, если есть что. */
function resume(code: string): void {
  if (state.code === code) return;
  controller?.abort();
  controller = null;
  record = loadRecord(code);
  root = null;
  memory = new Map();
  already = new Set();
  if (!record) {
    set({ ...IDLE, code });
    return;
  }
  set({
    code,
    local: true,
    status: statusFor(record, already),
    phase: 'checking',
    needs: null,
    message: null,
    targets: record.uploads,
    titles: titlesOf(record),
  });
  void prepare();
}

/** Комнаты больше нет: остановить заливку и забыть о ней. */
export function stopUploads(): void {
  controller?.abort();
  controller = null;
  record = null;
  root = null;
  memory = new Map();
  already = new Set();
  pruneRecords(null);
  set(IDLE);
}

export const uploadActions = {
  /** Вызывать из клика: без жеста браузер разрешение не спросит. */
  async grantFolder(): Promise<void> {
    const folder = await grantAccess();
    if (folder.status === 'ready') root = folder.handle;
    await continueIfReady();
  },
  /** Ведущий снова открыл файл пака после перезагрузки. */
  async openPackFile(file: File): Promise<void> {
    const wanted = state.needs?.files ?? [];
    try {
      const { pack, media } = await readPackFile(file.name, new Uint8Array(await file.arrayBuffer()));
      if (!wanted.some((source) => source.packId === pack.id)) {
        const names = wanted.map((source) => `«${source.title ?? source.packId}»`).join(', ');
        set({ message: `Это другой пак — нужен ${names}` });
        return;
      }
      memory.set(pack.id, new Map(media.map((item) => [item.name, item.bytes])));
    } catch (cause) {
      set({
        message: cause instanceof Error ? cause.message : 'Не удалось открыть файл',
      });
      return;
    }
    set({ message: null });
    await continueIfReady();
  },
  /** Лить то, что есть; недостающее уйдёт в «не загрузились». */
  skipMissing(): void {
    void run();
  },
  /** Ещё раз: узнать, что уже залито, и долить остальное. */
  retry(): void {
    void prepare();
  },
};

/** Состояние заливки — для экранов, которые только показывают его. */
export const useUploadsState = (): UploadsState => useSyncExternalStore(subscribe, getState);

const NOTHING: ReadonlySet<string> = new Set();

/** Медиа, которые ещё летят в облако (`/uploads/<space>/<file>`): табло и ведущему — «Загружается…». */
export function usePendingMedia(): ReadonlySet<string> {
  return useUploadsState().status?.pending ?? NOTHING;
}

/**
 * Заливка медиа локальных паков комнаты ведущего: после перезагрузки страницы
 * докачивает недостающее (что залито — спрашивает у сервера), с закрытием
 * комнаты останавливается и забывает о ней.
 */
export function useUploads(code: string | null, closed: boolean): UploadsState & typeof uploadActions {
  const current = useUploadsState();
  useEffect(() => {
    if (code) resume(code);
  }, [code]);
  useEffect(() => {
    if (closed) stopUploads();
  }, [closed]);
  return { ...current, ...uploadActions };
}

/** Медиа, которые не залились и в игру не попадут (`/uploads/<space>/<file>`). */
export function useFailedMedia(): ReadonlySet<string> {
  const failed = useUploadsState().status?.failed;
  return useMemo(() => new Set((failed ?? []).map(boardSrc)), [failed]);
}
