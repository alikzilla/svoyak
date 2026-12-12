import { MAX_MEDIA_BYTES, isSafeId, type Pack } from '@svoyak/shared';
import { eachMedia, readSiq } from '../editor/siq/readSiq';
import { createLocalPackFolder, isSafeMediaName, removeLocalPack, stripControl, writeLocalMediaAs, writeLocalPack } from './localPacks';
import { readSvoyak } from './svoyakFile';

function safeName(raw: string): string {
  const clean = stripControl(raw.replace(/[/\\]/g, '_')).replace(/^\.+/, '');
  return isSafeMediaName(clean) ? clean : 'file';
}

function decoded(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function uniqueName(raw: string, used: Set<string>): string {
  const base = safeName(raw);
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) {
    const dot = base.lastIndexOf('.');
    name = dot > 0 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`;
  }
  used.add(name.toLowerCase());
  return name;
}

/** Читает .svoyak/.siq в память: пак со ссылками `media/<имя>` и его файлы.
 *  У пака из .siq своего id нет (разбор ставит заглушку) — здесь он пустой:
 *  id выдаёт тот, кто знает, зачем пак открыт. */
export function readArchive(
  name: string,
  bytes: Uint8Array,
): { pack: Pack; media: Array<{ name: string; bytes: Uint8Array }>; warnings: string[] } {
  const warnings: string[] = [];
  const media: Array<{ name: string; bytes: Uint8Array }> = [];

  if (/\.svoyak$/i.test(name)) {
    const read = readSvoyak(bytes);
    for (const [path, data] of read.files) media.push({ name: path.slice('media/'.length), bytes: data });
    return { pack: read.pack, media, warnings };
  }

  const read = readSiq(bytes);
  const error = read.report.find((entry) => entry.level === 'error');
  if (error) throw new Error(error.message);
  for (const entry of read.report) if (entry.level === 'warning') warnings.push(entry.message);
  const pack = read.pack;
  const used = new Set<string>();
  const renamed = new Map<string, string>();
  for (const [src, data] of read.files) {
    const written = uniqueName(decoded(src.slice(src.lastIndexOf('/') + 1)), used);
    renamed.set(src, `media/${written}`);
    media.push({ name: written, bytes: data.bytes });
  }
  for (const slot of eachMedia(pack)) {
    const item = slot.get();
    const next = item && renamed.get(item.src);
    if (item && next) slot.set({ ...item, src: next });
  }
  return { pack: { ...pack, id: '' }, media, warnings };
}

/**
 * Пак из файла только для этой игры («Открыть файл пака»). Без своего id
 * (.siq) он получает id по содержимому файла: тот же файл после перезагрузки
 * узнаётся, разные файлы не путаются.
 */
export async function readPackFile(
  name: string,
  bytes: Uint8Array,
): Promise<{ pack: Pack; media: Array<{ name: string; bytes: Uint8Array }>; warnings: string[] }> {
  const read = readArchive(name, bytes);
  if (read.pack.id) return read;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  const hex = Array.from(digest.subarray(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { ...read, pack: { ...read.pack, id: `siq-${hex}` } };
}

/** Распаковывает .svoyak/.siq из корня папки в отдельную папку пака. Архив не удаляется. */
export async function unpackArchive(
  root: FileSystemDirectoryHandle,
  name: string,
  takenIds: Set<string>,
): Promise<{ folder: string; pack: Pack; warnings: string[] }> {
  const file = await (await root.getFileHandle(name)).getFile();
  const read = readArchive(name, new Uint8Array(await file.arrayBuffer()));
  const { media, warnings } = read;
  let pack = read.pack;

  // id из чужого .svoyak мог быть любым: такой облако не примет при переносе.
  if (!pack.id || !isSafeId(pack.id) || takenIds.has(pack.id)) pack = { ...pack, id: crypto.randomUUID() };

  const folder = await createLocalPackFolder(root, pack.title);
  try {
    for (const item of media) {
      await writeLocalMediaAs(root, folder, item.name, new Blob([item.bytes as BlobPart]));
      if (item.bytes.byteLength > MAX_MEDIA_BYTES) warnings.push(`«${item.name}» больше 50 МБ — в игре не покажется`);
    }
    await writeLocalPack(root, folder, pack);
  } catch (error) {
    await removeLocalPack(root, folder).catch(() => undefined);
    throw error;
  }
  return { folder, pack, warnings };
}
