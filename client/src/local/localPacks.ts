import { collectMediaRefs, mediaTypeInfo, summarizePack, type Media, type Pack, type PackSummary } from '@svoyak/shared';
import { folderNameFor } from './folderName';

export type LocalPackEntry =
  | { folder: string; status: 'ok'; pack: Pack; summary: PackSummary }
  | { folder: string; status: 'broken'; reason: string };

const PACK_FILE = 'pack.json';
const MEDIA_DIR = 'media';
const ARCHIVE = /\.(svoyak|siq)$/i;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function readJson(dir: FileSystemDirectoryHandle): Promise<unknown> {
  const file = await (await dir.getFileHandle(PACK_FILE)).getFile();
  return JSON.parse(await file.text());
}

function parsePack(raw: unknown): Pack {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('pack.json: ожидался объект');
  const pack = raw as Partial<Pack>;
  if (typeof pack.id !== 'string' || typeof pack.title !== 'string' || !Array.isArray(pack.rounds) || !pack.final) {
    throw new Error('pack.json: это не пак');
  }
  const { format: _format, ...rest } = raw as Pack & { format?: number };
  return rest;
}

export async function listLocalPacks(root: FileSystemDirectoryHandle): Promise<{ packs: LocalPackEntry[]; archives: string[] }> {
  const packs: LocalPackEntry[] = [];
  const archives: string[] = [];
  for await (const [name, handle] of root.entries()) {
    if (handle.kind === 'file') {
      if (ARCHIVE.test(name)) archives.push(name);
      continue;
    }
    if (name.startsWith('.')) continue;
    try {
      const pack = parsePack(await readJson(handle));
      packs.push({ folder: name, status: 'ok', pack, summary: summarizePack(pack) });
    } catch (error) {
      const missing = error instanceof Error && error.name === 'NotFoundError';
      packs.push({ folder: name, status: 'broken', reason: missing ? 'нет файла pack.json' : message(error) });
    }
  }
  return { packs, archives };
}

export async function readLocalPack(root: FileSystemDirectoryHandle, folder: string): Promise<Pack> {
  return parsePack(await readJson(await root.getDirectoryHandle(folder)));
}

export async function writeLocalPack(root: FileSystemDirectoryHandle, folder: string, pack: Pack): Promise<void> {
  const dir = await root.getDirectoryHandle(folder, { create: true });
  const writable = await (await dir.getFileHandle(PACK_FILE, { create: true })).createWritable();
  try {
    await writable.write(JSON.stringify({ format: 1, ...pack }, null, 2));
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => undefined);
    throw error;
  }
}

export async function createLocalPackFolder(root: FileSystemDirectoryHandle, title: string): Promise<string> {
  const taken = new Set<string>();
  for await (const [name] of root.entries()) taken.add(name);
  const folder = folderNameFor(title, taken);
  await root.getDirectoryHandle(folder, { create: true });
  return folder;
}

export async function addLocalMedia(
  root: FileSystemDirectoryHandle,
  folder: string,
  file: Blob,
  type: string,
): Promise<Media> {
  const info = mediaTypeInfo(type);
  if (!info) throw new Error('Поддерживаются только картинки, аудио и видео');
  const name = `${crypto.randomUUID()}${info.extension}`;
  const dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle(MEDIA_DIR, { create: true });
  const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
  try {
    await writable.write(file);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => undefined);
    await dir.removeEntry(name).catch(() => undefined);
    throw error;
  }
  return { kind: info.kind, src: `${MEDIA_DIR}/${name}` };
}

/** Имя файла из `media/<имя>`; всё остальное (выход из папки, URL) — null. */
function mediaName(src: string): string | null {
  const match = /^media\/([^/\\]+)$/.exec(src);
  const name = match?.[1];
  if (!name || name === '.' || name === '..') return null;
  return name;
}

export async function readLocalMedia(root: FileSystemDirectoryHandle, folder: string, src: string): Promise<File | null> {
  const name = mediaName(src);
  if (!name) return null;
  try {
    const dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle(MEDIA_DIR);
    return await (await dir.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

export async function listLocalMedia(
  root: FileSystemDirectoryHandle,
  folder: string,
): Promise<Array<{ name: string; bytes: number }>> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle(MEDIA_DIR);
  } catch {
    return [];
  }
  const files: Array<{ name: string; bytes: number }> = [];
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === 'file') files.push({ name, bytes: (await handle.getFile()).size });
  }
  return files;
}

export async function removeLocalPack(root: FileSystemDirectoryHandle, folder: string): Promise<void> {
  await root.removeEntry(folder, { recursive: true });
}

/** Удаляет файлы `media/`, на которые пак не ссылается; возвращает их число. */
export async function pruneLocalMedia(root: FileSystemDirectoryHandle, folder: string, pack: Pack): Promise<number> {
  const used = new Set<string>();
  for (const src of collectMediaRefs(pack)) {
    const name = mediaName(src);
    if (name) used.add(name);
  }
  const dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle(MEDIA_DIR).catch(() => null);
  if (!dir) return 0;
  let removed = 0;
  for (const { name } of await listLocalMedia(root, folder)) {
    if (used.has(name)) continue;
    await dir.removeEntry(name);
    removed++;
  }
  return removed;
}

/** Убирает управляющие символы из имени. */
export const stripControl = (name: string): string => [...name].filter((char) => char.charCodeAt(0) >= 32).join('');

/** Одно безопасное имя файла: не путь, не скрытый файл, не `..`. */
export function isSafeMediaName(name: string): boolean {
  return name.length > 0 && !/[/\\]/.test(name) && !name.startsWith('.') && ![...name].some((char) => char.charCodeAt(0) < 32);
}

/** Записывает медиа под заданным именем (для распаковки архивов). */
export async function writeLocalMediaAs(
  root: FileSystemDirectoryHandle,
  folder: string,
  name: string,
  blob: Blob,
): Promise<void> {
  if (!isSafeMediaName(name)) throw new Error(`Недопустимое имя файла «${name}»`);
  const dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle(MEDIA_DIR, { create: true });
  const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => undefined);
    await dir.removeEntry(name).catch(() => undefined);
    throw error;
  }
}
