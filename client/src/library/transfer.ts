import { MEDIA_TYPES, collectMediaRefs, mediaTypeInfo, type Media, type Pack } from '@svoyak/shared';
import { fetchPack, importCloudPack, removePack, savePack, uploadMedia } from '../editor/api.js';
import { eachMedia } from '../editor/siq/readSiq.js';
import {
  createLocalPackFolder,
  isSafeMediaName,
  listLocalPacks,
  readLocalMedia,
  readLocalPack,
  removeLocalPack,
  writeLocalMediaAs,
  writeLocalPack,
} from '../local/localPacks.js';

export type TransferMode = 'move' | 'copy';
export type TransferProgress = (done: number, total: number) => void;

/** Облачный API, которым пользуется перенос. */
export interface CloudApi {
  fetchPack(id: string): Promise<Pack>;
  importPack(pack: Pack): Promise<Pack>;
  savePack(pack: Pack): Promise<{ pack: Pack }>;
  uploadMedia(packId: string, file: Blob, type: string): Promise<Media>;
  removePack(id: string): Promise<void>;
}

/** Всё внешнее для переноса — чтобы в тестах подменить облако и диск. */
export interface TransferDeps {
  root: FileSystemDirectoryHandle;
  cloud: CloudApi;
  /** Скачивание и проверка `/uploads/…`. */
  fetch: (src: string, init?: RequestInit) => Promise<Response>;
}

export function transferDeps(root: FileSystemDirectoryHandle): TransferDeps {
  return {
    root,
    cloud: { fetchPack, importPack: importCloudPack, savePack, uploadMedia, removePack },
    fetch: (src, init) => fetch(src, init),
  };
}

const EXTERNAL = /^https?:/i;
const UPLOADS = /^\/uploads\/[^/]+\/[^/]+$/;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Пак-назначение: `copy` — новый id и « (копия)», `move` — тот же пак. */
function destination(source: Pack, mode: TransferMode): Pack {
  const draft = structuredClone(source);
  return mode === 'copy' ? { ...draft, id: crypto.randomUUID(), title: `${source.title} (копия)` } : draft;
}

/** Ссылки, которые надо перенести: всё, кроме внешних URL. */
const movable = (pack: Pack): string[] => [...collectMediaRefs(pack)].filter((src) => !EXTERNAL.test(src));

function rewrite(pack: Pack, renamed: Map<string, string>): Pack {
  const next = structuredClone(pack);
  for (const slot of eachMedia(next)) {
    const media = slot.get();
    const to = media && renamed.get(media.src);
    if (media && to) slot.set({ ...media, src: to });
  }
  return next;
}

const TYPE_BY_EXTENSION: Record<string, string> = { '.jpeg': 'image/jpeg' };
for (const [type, info] of Object.entries(MEDIA_TYPES)) TYPE_BY_EXTENSION[info.extension] ??= type;

const extensionOf = (name: string): string => /\.[^./\\]+$/.exec(name)?.[0].toLowerCase() ?? '';
const lastSegment = (src: string): string => src.slice(src.lastIndexOf('/') + 1);

/** MIME-тип для загрузки в облако: по типу файла, иначе по расширению. */
function mediaType(blob: Blob, src: string): string {
  const type = (blob.type.split(';')[0] ?? '').trim().toLowerCase();
  if (mediaTypeInfo(type)) return type;
  const byExtension = TYPE_BY_EXTENSION[extensionOf(src)];
  if (byExtension) return byExtension;
  throw new Error(`Файл «${src}»: формат не поддерживается`);
}

async function download(deps: TransferDeps, src: string): Promise<Blob> {
  let response: Response;
  try {
    response = await deps.fetch(src);
  } catch {
    throw new Error(`Файл «${src}» не скачался: нет связи с сервером`);
  }
  if (!response.ok) throw new Error(`Файл «${src}» не скачался: ошибка ${response.status}`);
  try {
    return await response.blob();
  } catch {
    throw new Error(`Файл «${src}» не скачался: связь оборвалась`);
  }
}

async function cloudReadable(deps: TransferDeps, src: string): Promise<boolean> {
  try {
    let response = await deps.fetch(src, { method: 'HEAD' });
    if (response.status === 405) {
      response = await deps.fetch(src);
      await response.body?.cancel();
    }
    return response.ok;
  } catch {
    return false;
  }
}

/** Шаг 4: каждое `src` пака-назначения читается. Внешние URL не проверяем. */
async function verify(pack: Pack, readable: (src: string) => Promise<boolean>): Promise<void> {
  for (const src of movable(pack)) {
    if (!(await readable(src))) throw new Error(`Проверка не прошла: файл «${src}» не читается после переноса`);
  }
}

/** В облаке лежит пак с этим id, недописанный прерванным переносом «В облако». */
export class LeftoverCloudCopyError extends Error {
  constructor(readonly packId: string) {
    super('В облаке осталась недоделанная копия этого пака — прошлый перенос прервался.');
    this.name = 'LeftoverCloudCopyError';
  }
}

const statusOf = (error: unknown): number | undefined =>
  typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
    ? error.status
    : undefined;

/** Готовый облачный пак ссылок `media/…` не содержит: они остаются только у
 *  копии, которую перенос создал, но не дописал. */
const isLeftoverCopy = (pack: Pack): boolean => [...collectMediaRefs(pack)].some((src) => src.startsWith('media/'));

/** Шаг 1. Пак с тем же id уже в облаке: если это недоделанная копия — говорим
 *  об этом отдельно, чтобы окно предложило её удалить. */
async function importDraft(deps: TransferDeps, draft: Pack): Promise<Pack> {
  try {
    return await deps.cloud.importPack(draft);
  } catch (error) {
    if (statusOf(error) !== 409) throw error;
    const existing = await deps.cloud.fetchPack(draft.id).catch(() => null);
    if (existing && isLeftoverCopy(existing)) throw new LeftoverCloudCopyError(draft.id);
    throw error;
  }
}

/** Шаг 5. Копия уже на месте и проверена — её не трогаем, даже если исходник не удалился. */
async function removeSource(remove: () => Promise<void>, where: string): Promise<void> {
  try {
    await remove();
  } catch (error) {
    throw new Error(`Пак уже ${where}, но исходник удалить не удалось: ${message(error)}`);
  }
}

/** Локальный пак → облако. Исходная папка удаляется только при `move` и только после проверки. */
export async function toCloud(
  deps: TransferDeps,
  folder: string,
  mode: TransferMode,
  onProgress?: TransferProgress,
): Promise<Pack> {
  const source = await readLocalPack(deps.root, folder);
  const draft = destination(source, mode);
  const sources = movable(draft);

  // (1) Ошибка здесь — назначения нет; удалять нечего (а пак с тем же id в облаке — чужой
  // или недоделанная копия, которую удаляет только retryOverLeftover).
  const created = await importDraft(deps, draft);
  let stored: Pack;
  try {
    // (2)
    const renamed = new Map<string, string>();
    onProgress?.(0, sources.length);
    for (const [index, src] of sources.entries()) {
      let blob: Blob | null;
      if (UPLOADS.test(src)) blob = await download(deps, src);
      else {
        blob = await readLocalMedia(deps.root, folder, src);
        if (!blob) throw new Error(`Файл «${src}» не найден в папке пака`);
      }
      const media = await deps.cloud.uploadMedia(created.id, blob, mediaType(blob, src));
      renamed.set(src, media.src);
      onProgress?.(index + 1, sources.length);
    }
    // (3)
    await deps.cloud.savePack(rewrite({ ...draft, id: created.id }, renamed));
    // (4) Проверяем то, что облако отдаёт, а не то, что отправили.
    stored = await deps.cloud.fetchPack(created.id);
    await verify(stored, (src) => cloudReadable(deps, src));
  } catch (error) {
    try {
      await deps.cloud.removePack(created.id);
    } catch {
      throw new Error(
        `${message(error)}. В облаке могла остаться недоделанная копия «${created.title}» — удалите её из списка паков или повторите перенос.`,
        { cause: error },
      );
    }
    throw error;
  }
  // (5)
  if (mode === 'move') await removeSource(() => removeLocalPack(deps.root, folder), 'в облаке');
  return stored;
}

/** «Удалить недоделанную копию и повторить»: ещё раз убеждаемся, что в облаке
 *  именно недописанная копия, а не готовый пак, удаляем её и переносим заново. */
export async function retryOverLeftover(
  deps: TransferDeps,
  folder: string,
  onProgress?: TransferProgress,
): Promise<Pack> {
  const source = await readLocalPack(deps.root, folder);
  const existing = await deps.cloud.fetchPack(source.id);
  if (!isLeftoverCopy(existing)) throw new Error('Такой пак уже в облаке');
  await deps.cloud.removePack(source.id);
  return toCloud(deps, folder, 'move', onProgress);
}

/** Имя файла на диске: из адреса, если оно безопасное и свободное, иначе новое. */
function localName(src: string, blob: Blob, used: Set<string>): string {
  const tail = lastSegment(src);
  let name =
    isSafeMediaName(tail) && !/[<>:"|?*%]/.test(tail)
      ? tail
      : `${crypto.randomUUID()}${mediaTypeInfo((blob.type.split(';')[0] ?? '').trim().toLowerCase())?.extension ?? extensionOf(tail)}`;
  while (used.has(name.toLowerCase())) name = `${crypto.randomUUID()}${extensionOf(name)}`;
  used.add(name.toLowerCase());
  return name;
}

/** Облачный пак → папка на диске. Облачный пак удаляется только при `move` и только после проверки. */
export async function toDevice(
  deps: TransferDeps,
  cloudId: string,
  mode: TransferMode,
  onProgress?: TransferProgress,
): Promise<{ folder: string; pack: Pack }> {
  const source = await deps.cloud.fetchPack(cloudId);
  const draft = destination(source, mode);
  if (mode === 'move') {
    const { packs } = await listLocalPacks(deps.root);
    const same = packs.find((entry) => entry.status === 'ok' && entry.pack.id === draft.id);
    if (same) {
      throw new Error(
        `Этот пак уже есть на устройстве — в папке «${same.folder}». Скопируйте его или удалите ту папку.`,
      );
    }
  }
  const sources = movable(draft);

  // (1)
  const folder = await createLocalPackFolder(deps.root, draft.title);
  let stored: Pack;
  try {
    // (2)
    const renamed = new Map<string, string>();
    const used = new Set<string>();
    onProgress?.(0, sources.length);
    for (const [index, src] of sources.entries()) {
      if (!UPLOADS.test(src)) throw new Error(`Файл «${src}»: непонятный адрес, скачать нельзя`);
      const blob = await download(deps, src);
      const name = localName(src, blob, used);
      await writeLocalMediaAs(deps.root, folder, name, blob);
      renamed.set(src, `media/${name}`);
      onProgress?.(index + 1, sources.length);
    }
    // (3)
    await writeLocalPack(deps.root, folder, rewrite(draft, renamed));
    // (4)
    stored = await readLocalPack(deps.root, folder);
    await verify(stored, async (src) => (await readLocalMedia(deps.root, folder, src)) !== null);
  } catch (error) {
    await removeLocalPack(deps.root, folder).catch(() => undefined);
    throw error;
  }
  // (5)
  if (mode === 'move') await removeSource(() => deps.cloud.removePack(cloudId), 'на устройстве');
  return { folder, pack: stored };
}
