import { MEDIA_TYPES, TEMP_SPACE_MAX_BYTES, type LocalMediaFile, type Pack, type UploadTarget } from '@svoyak/shared';

/** Медиа локального пака в файле — `media/<файл>`. */
const LOCAL_PREFIX = 'media/';
/** Пространство, которого нет: ссылка на файл, не долетевший до облака. */
const MISSING_SPACE = 'missing';

export interface PlannedSpace {
  spaceId: string;
  files: LocalMediaFile[];
  bytes: number;
}

/** Ключ файла локального пака в раскладке: однозначный при любых символах в id и имени. */
export const placementKey = (packId: string, file: string): string => JSON.stringify([packId, file]);

/** Расширения, которые знает сервер: только они переходят в имя файла в облаке. */
const KNOWN_EXTENSIONS = new Set(Object.values(MEDIA_TYPES).map((info) => info.extension));

/**
 * Имя файла в папке `media/` локального пака: любое, лишь бы одним безопасным
 * сегментом — паки из .siq хранят кириллицу, пробелы и «(2)».
 */
export function isLocalFileName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 255 &&
    !name.startsWith('.') &&
    !/[/\\]/.test(name) &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f]/.test(name)
  );
}

/** Своё имя файла в облаке: `<id><расширение>`, расширение — только знакомое. */
export function uploadName(file: string, makeId: () => string): string {
  const dot = file.lastIndexOf('.');
  const extension = dot > 0 ? file.slice(dot).toLowerCase() : '';
  return `${makeId()}${KNOWN_EXTENSIONS.has(extension) ? extension : ''}`;
}

/**
 * Раскладывает файлы игры по временным пространствам — по порядку, новое
 * пространство, когда следующий файл в текущее уже не влезает: один объект
 * медиа на бесплатном тарифе держит не больше 1 ГБ.
 */
export function planSpaces(files: LocalMediaFile[], makeId: () => string): PlannedSpace[] {
  const spaces: PlannedSpace[] = [];
  let current: PlannedSpace | null = null;
  for (const file of files) {
    if (!current || current.bytes + file.bytes > TEMP_SPACE_MAX_BYTES) {
      current = { spaceId: makeId(), files: [], bytes: 0 };
      spaces.push(current);
    }
    current.files.push(file);
    current.bytes += file.bytes;
  }
  return spaces;
}

/**
 * Каждому файлу — своё имя в его пространстве: исходные имена могут совпасть
 * у двух паков или не пройти в адрес. `placement` — ключ файла → адрес на
 * табло (`/uploads/<space>/<имя>`), `uploads` — куда ведущему заливать.
 */
export function placeUploads(
  spaces: PlannedSpace[],
  makeId: () => string,
): { placement: Map<string, string>; uploads: UploadTarget[] } {
  const placement = new Map<string, string>();
  const uploads: UploadTarget[] = [];
  for (const space of spaces) {
    for (const file of space.files) {
      const src = `/uploads/${space.spaceId}/${uploadName(file.file, makeId)}`;
      placement.set(placementKey(file.packId, file.file), src);
      uploads.push({ packId: file.packId, file: file.file, url: `/api${src}` });
    }
  }
  return { placement, uploads };
}

function rewrite(value: unknown, packId: string, placement: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => rewrite(item, packId, placement));
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'src' && typeof item === 'string' && item.startsWith(LOCAL_PREFIX)) {
      const file = item.slice(LOCAL_PREFIX.length);
      out[key] = placement.get(placementKey(packId, file)) ?? `/uploads/${MISSING_SPACE}/${encodeURIComponent(file)}`;
    } else {
      out[key] = rewrite(item, packId, placement);
    }
  }
  return out;
}

/**
 * Ссылки `media/<файл>` локальных паков — на адреса из `placement`. Файл,
 * которого нет в раскладке (не вошёл в игру или больше 50 МБ), ведёт в
 * `/uploads/missing/…`: табло покажет «нет файла», а не битую картинку.
 */
export function rewriteLocalPacks(packs: Pack[], placement: Map<string, string>): Pack[] {
  return packs.map((pack) => rewrite(pack, pack.id, placement) as Pack);
}
