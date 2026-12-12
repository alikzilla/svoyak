import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { Pack } from '@svoyak/shared';
import { eachMedia } from '../editor/siq/readSiq';
import { isSafeMediaName, stripControl } from './localPacks';

const NOT_A_PACK = 'Это не пак Свояка или он из более новой версии';
const FORMAT = 1;

/** Имя для файла в архиве: хвост ссылки без запроса, без опасных символов. */
function nameFromSrc(src: string): string {
  const tail = (src.split(/[?#]/)[0] ?? '').split(/[/\\]/).pop() ?? '';
  const clean = stripControl(tail).replace(/^\.+/, '');
  return clean || 'file';
}

/** Переносимый файл: pack.json и media/<имя> в одном zip. */
export async function writeSvoyak(pack: Pack, media: Array<{ src: string; blob: Blob }>): Promise<Blob> {
  const names = new Map<string, string>();
  const used = new Set<string>();
  const entries: Zippable = {};
  for (const item of media) {
    if (names.has(item.src)) continue;
    const base = nameFromSrc(item.src);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const dot = base.lastIndexOf('.');
      name = dot > 0 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`;
    }
    used.add(name.toLowerCase());
    names.set(item.src, name);
    // Картинки и видео уже сжаты — повторно жать бессмысленно.
    entries[`media/${name}`] = [new Uint8Array(await item.blob.arrayBuffer()), { level: 0 }];
  }

  const copy = structuredClone(pack);
  for (const slot of eachMedia(copy)) {
    const media = slot.get();
    const name = media && names.get(media.src);
    if (media && name) slot.set({ ...media, src: `media/${name}` });
  }
  entries['pack.json'] = strToU8(JSON.stringify({ format: FORMAT, ...copy }, null, 2));
  const bytes = zipSync(entries);
  return new Blob([bytes as BlobPart], { type: 'application/zip' });
}

export function readSvoyak(bytes: Uint8Array): { pack: Pack; files: Map<string, Uint8Array> } {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error(NOT_A_PACK);
  }
  const packJson = entries['pack.json'];
  if (!packJson) throw new Error(NOT_A_PACK);
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(packJson));
  } catch {
    throw new Error(NOT_A_PACK);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(NOT_A_PACK);
  const { format, ...rest } = raw as Pack & { format?: number };
  if (typeof format === 'number' && format > FORMAT) throw new Error(NOT_A_PACK);
  if (typeof rest.id !== 'string' || !Array.isArray(rest.rounds) || !rest.final) throw new Error(NOT_A_PACK);

  // Пути в архиве — чужой ввод: берём только media/<одно безопасное имя>.
  const files = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(entries)) {
    const match = /^media\/([^/]+)$/.exec(path);
    if (match && isSafeMediaName(match[1] as string)) files.set(path, data);
  }
  return { pack: rest, files };
}
