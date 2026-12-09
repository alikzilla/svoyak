import { strFromU8, unzipSync } from 'fflate';
import type { Media, Pack } from '@svoyak/shared';
import { parseSiqContent, type ImportEntry } from './parseContent.js';

/** Медиа в архиве лежит по папкам, а имена файлов закодированы как в URL. */
const MEDIA_DIRS = ['images', 'audio', 'video', 'texts'];

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

export interface SiqFile {
  bytes: Uint8Array;
  type: string;
}

export interface ReadSiq {
  pack: Pack;
  report: ImportEntry[];
  /** Файлы по ссылке `src`, как она записана в паке после разбора. */
  files: Map<string, SiqFile>;
}

function decodeName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const dirName = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
};

/** Все медиа-ссылки пака — чтобы переписать их после загрузки файлов. */
export function* eachMedia(pack: Pack): Generator<{ get: () => Media | undefined; set: (media: Media) => void }> {
  for (const round of pack.rounds) {
    for (const theme of round.themes) {
      for (const question of theme.questions) {
        yield { get: () => question.media, set: (media) => (question.media = media) };
        yield { get: () => question.answerMedia, set: (media) => (question.answerMedia = media) };
      }
    }
  }
  for (const theme of pack.final.themes) {
    yield { get: () => theme.question.media, set: (media) => (theme.question.media = media) };
    yield { get: () => theme.question.answerMedia, set: (media) => (theme.question.answerMedia = media) };
  }
}

const failed = (message: string): ReadSiq => ({
  pack: parseSiqContent('').pack,
  report: [{ level: 'error', message }],
  files: new Map(),
});

/**
 * Разбор .siq прямо в браузере ведущего: content.xml и файлы, на которые он
 * ссылается. Сервер получает уже готовый пак и файлы по одному — архив на
 * сотни мегабайт целиком в бесплатный Cloudflare не пролез бы.
 */
export function readSiq(archive: Uint8Array): ReadSiq {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(archive);
  } catch (cause) {
    return failed(`Файл не читается как архив: ${cause instanceof Error ? cause.message : 'ошибка'}`);
  }

  const names = Object.keys(entries);
  const contentName = names.find((name) => baseName(name).toLowerCase() === 'content.xml');
  if (!contentName) return failed('В архиве нет content.xml — это не пак SIGame');

  const { pack, report } = parseSiqContent(strFromU8(entries[contentName] as Uint8Array));

  // Имя файла из ссылки ищем среди распакованных: в архиве оно закодировано.
  const byName = new Map<string, string>();
  for (const name of names) {
    if (name.endsWith('/')) continue;
    const dir = dirName(name).toLowerCase();
    if (!MEDIA_DIRS.some((folder) => dir === folder || dir.endsWith(`/${folder}`))) continue;
    byName.set(decodeName(baseName(name)).toLowerCase(), name);
  }

  const files = new Map<string, SiqFile>();
  let missing = 0;
  for (const slot of eachMedia(pack)) {
    const media = slot.get();
    if (!media) continue;
    // Внешние ссылки оставляем как есть: их не было в архиве.
    if (/^https?:\/\//i.test(media.src)) continue;
    const key = decodeName(media.src).toLowerCase();
    if (files.has(media.src)) continue;
    const entryName = byName.get(key);
    const type = entryName ? TYPES[extensionOf(decodeName(entryName))] : undefined;
    if (!entryName || !type) {
      missing += 1;
      report.push({
        level: 'warning',
        message: entryName ? `Файл «${media.src}» в неподдерживаемом формате` : `Файл «${media.src}» не найден в архиве`,
      });
      continue;
    }
    files.set(media.src, { bytes: entries[entryName] as Uint8Array, type });
  }

  const questions = pack.rounds.reduce(
    (sum, round) => sum + round.themes.reduce((inner, theme) => inner + theme.questions.length, 0),
    0,
  );
  report.unshift({
    level: 'info',
    message: `Перенесено вопросов: ${questions}, тем финала: ${pack.final.themes.length}, файлов: ${files.size}${
      missing > 0 ? `, не найдено файлов: ${missing}` : ''
    }`,
  });

  return { pack, report, files };
}
