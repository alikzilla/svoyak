import type { Pack, PackIssue, PackSummary } from '@svoyak/shared';
import type { ImportEntry } from './siq/parseContent.js';

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    const message =
      typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `Ошибка ${response.status}`;
    // Код ответа — для тех, кому мало текста (перенос отличает 409 от прочих).
    throw Object.assign(new Error(message), { status: response.status });
  }
  return (await response.json()) as T;
}

export const listPacks = async (): Promise<PackSummary[]> =>
  (await json<{ packs: PackSummary[] }>(await fetch('/api/packs'))).packs;

export const fetchPack = async (id: string): Promise<Pack> =>
  (await json<{ pack: Pack }>(await fetch(`/api/packs/${id}`))).pack;

export const createPack = async (title: string): Promise<Pack> =>
  (
    await json<{ pack: Pack }>(
      await fetch('/api/packs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title }),
      }),
    )
  ).pack;

export const savePack = async (pack: Pack): Promise<{ pack: Pack; issues: PackIssue[] }> =>
  json<{ pack: Pack; issues: PackIssue[] }>(
    await fetch(`/api/packs/${pack.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pack }),
    }),
  );

/** Перенос «В облако»: пак целиком, с его id. Уже есть такой — 409 «Такой пак уже в облаке». */
export const importCloudPack = async (pack: Pack): Promise<Pack> => {
  // Поле локального pack.json в облако не уходит.
  const { format: _format, ...clean } = pack as Pack & { format?: unknown };
  return (
    await json<{ pack: Pack }>(
      await fetch('/api/packs/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pack: clean }),
      }),
    )
  ).pack;
};

export const removePack = async (id: string): Promise<void> => {
  await json<{ ok: boolean }>(await fetch(`/api/packs/${id}`, { method: 'DELETE' }));
};

/** Загрузка файла для вопроса: тело запроса — сам файл, без формы. Так
 *  Cloudflare передаёт его в хранилище потоком, не держа целиком в памяти. */
export const uploadMedia = async (packId: string, file: Blob, type = file.type) => {
  const response = await fetch(`/api/packs/${packId}/media`, {
    method: 'PUT',
    headers: { 'content-type': type || 'application/octet-stream' },
    body: file,
  });
  return (await json<{ media: { kind: 'image' | 'audio' | 'video'; src: string } }>(response)).media;
};

/** Импорт: чужой JSON сохраняем как новый пак, чтобы не затереть существующий. */
export async function importPackFile(file: File): Promise<Pack> {
  const parsed: unknown = JSON.parse(await file.text());
  if (typeof parsed !== 'object' || parsed === null || !('rounds' in parsed)) {
    throw new Error('Это не похоже на пак: нет раундов');
  }
  const incoming = parsed as Pack;
  const created = await createPack(incoming.title || 'Импортированный пак');
  const merged: Pack = { ...incoming, id: created.id, createdAt: created.createdAt };
  await savePack(merged);
  return merged;
}

export type { ImportEntry };

/** Импорт пака SIGame. Архив разбирает браузер, а на сервер уходят готовый
 *  пак и файлы по одному: архив на сотни мегабайт целиком сервер не примет. */
export async function importSiqFile(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<{ pack: Pack; report: ImportEntry[] }> {
  const { readSiq, eachMedia } = await import('./siq/readSiq.js');
  const parsed = readSiq(new Uint8Array(await file.arrayBuffer()));
  const fatal = parsed.report.find((entry) => entry.level === 'error');
  if (fatal) throw new Error(fatal.message);

  const created = await createPack(parsed.pack.title || 'Пак из SIGame');
  const uploaded = new Map<string, string>();
  const total = parsed.files.size;
  let done = 0;
  onProgress?.(done, total);
  for (const [src, siqFile] of parsed.files) {
    try {
      const media = await uploadMedia(created.id, new Blob([siqFile.bytes as BlobPart], { type: siqFile.type }), siqFile.type);
      uploaded.set(src, media.src);
    } catch (cause) {
      parsed.report.push({
        level: 'warning',
        message: `Файл «${src}» не загрузился: ${cause instanceof Error ? cause.message : 'ошибка'}`,
      });
    }
    done += 1;
    onProgress?.(done, total);
  }

  for (const slot of eachMedia(parsed.pack)) {
    const media = slot.get();
    const next = media ? uploaded.get(media.src) : undefined;
    if (media && next) slot.set({ ...media, src: next });
  }

  const pack: Pack = { ...parsed.pack, id: created.id, createdAt: created.createdAt, source: 'siq' };
  const saved = await savePack(pack);
  return { pack: saved.pack, report: parsed.report };
}

export function downloadPack(pack: Pack): void {
  const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${pack.id}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
