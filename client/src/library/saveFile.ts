import type { Pack } from '@svoyak/shared';
import { packFile, type PackRef, type PackStore } from './packStore.js';

// oxlint-disable-next-line no-control-regex -- управляющие символы в имени файла не нужны
const FORBIDDEN = /[/\\:*?"<>|\u0000-\u001f\u007f]/g;

/** «Сохранить файлом»: скачивает `.svoyak` пака; возвращает число медиа, которых не нашлось. */
export async function savePackAsFile(store: PackStore, ref: PackRef, pack: Pack): Promise<number> {
  const { blob, missing } = await packFile(store, ref, pack);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${pack.title.replace(FORBIDDEN, '-').trim() || 'Пак'}.svoyak`;
  link.click();
  // Большой файл браузер забирает не мгновенно — освобождаем адрес с запасом.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return missing;
}

export const missingNotice = (missing: number): string =>
  `Файл сохранён, но ${missing} медиа не нашлось — в файле на их месте остались ссылки.`;
