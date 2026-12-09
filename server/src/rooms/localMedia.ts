import { TEMP_SPACE_MAX_BYTES, type LocalMediaFile, type Pack } from '@svoyak/shared';

/** Медиа локального пака в файле — `media/<файл>`. */
const LOCAL_PREFIX = 'media/';
/** Пространство, которого нет: ссылка на файл, не долетевший до облака. */
const MISSING_SPACE = 'missing';

export interface PlannedSpace {
  spaceId: string;
  files: LocalMediaFile[];
  bytes: number;
}

/** Ключ файла локального пака в раскладке. */
export const placementKey = (packId: string, file: string): string => `${packId}/${file}`;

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

function rewrite(value: unknown, packId: string, placement: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => rewrite(item, packId, placement));
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'src' && typeof item === 'string' && item.startsWith(LOCAL_PREFIX)) {
      const file = item.slice(LOCAL_PREFIX.length);
      out[key] = `/uploads/${placement.get(placementKey(packId, file)) ?? MISSING_SPACE}/${file}`;
    } else {
      out[key] = rewrite(item, packId, placement);
    }
  }
  return out;
}

/**
 * Ссылки `media/<файл>` локальных паков — на временные пространства. Файл,
 * которого нет в раскладке (не вошёл в игру или больше 50 МБ), ведёт в
 * `/uploads/missing/…`: табло покажет «нет файла», а не битую картинку.
 */
export function rewriteLocalPacks(packs: Pack[], placement: Map<string, string>): Pack[] {
  return packs.map((pack) => rewrite(pack, pack.id, placement) as Pack);
}
