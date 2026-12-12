import { MEDIA_TYPES, mediaTypeInfo, type UploadTarget } from '@svoyak/shared';

export interface UploadStatus {
  total: number;
  done: number;
  /** Адреса заливки (`/api/uploads/…`), которые так и не залились. */
  failed: string[];
  /** Ещё не залитые файлы — как их видит табло: `/uploads/<space>/<file>`. */
  pending: Set<string>;
  /** Заливка остановлена насовсем (комнату закрыли) — с причиной. */
  stopped?: string;
}

export interface UploadOptions {
  concurrency: number;
  /** Уже залитые адреса — их не трогаем. */
  already: Set<string>;
  put: (url: string, blob: Blob) => Promise<void>;
  onProgress: (status: UploadStatus) => void;
  signal: AbortSignal;
}

/** Комнаты больше нет (410): лить дальше некуда, повторять бессмысленно. */
export class RoomGoneError extends Error {
  override name = 'RoomGoneError';
}

/** Повторов после первой неудачной попытки. */
export const UPLOAD_RETRIES = 3;
export const RETRY_PAUSE_MS = 2000;

/** Адрес файла на табло: тот же путь без `/api`. */
export const boardSrc = (url: string): string => url.replace(/^\/api(?=\/)/, '');

const EXTRA_TYPES: Record<string, string> = { '.jpeg': 'image/jpeg', '.jpe': 'image/jpeg', '.oga': 'audio/ogg' };

/** Тип файла для заливки: свой, если сервер его знает, иначе по расширению. */
export function mediaTypeFor(name: string, type: string): string {
  if (mediaTypeInfo(type)) return type;
  const dot = name.lastIndexOf('.');
  const extension = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  const known = Object.entries(MEDIA_TYPES).find(([, info]) => info.extension === extension)?.[0];
  return known ?? EXTRA_TYPES[extension] ?? 'application/octet-stream';
}

/**
 * Что показать в «не загрузились»: исходные имена файлов из пака — в адресе
 * заливки имя, которое выдал сервер, ведущему оно ничего не скажет. Одно имя
 * в нескольких паках — с названием пака.
 */
export function failedNames(failed: string[], targets: UploadTarget[], titles: Map<string, string>): string[] {
  const byUrl = new Map(targets.map((target) => [target.url, target]));
  const found = failed.map((url) => byUrl.get(url));
  const packsByName = new Map<string, Set<string>>();
  for (const target of found) {
    if (!target) continue;
    const packs = packsByName.get(target.file) ?? new Set<string>();
    packs.add(target.packId);
    packsByName.set(target.file, packs);
  }
  return failed.map((url, index) => {
    const target = found[index];
    if (!target) return decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
    if ((packsByName.get(target.file)?.size ?? 0) < 2) return target.file;
    return `${target.file} («${titles.get(target.packId) ?? target.packId}»)`;
  });
}

/** Пауза, которую обрывает отмена. false — отменили. */
function pause(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const snapshot = (status: UploadStatus): UploadStatus => ({
  ...status,
  failed: [...status.failed],
  pending: new Set(status.pending),
});

/**
 * Заливает файлы по порядку, не больше `concurrency` сразу. Упавший файл
 * повторяется до `UPLOAD_RETRIES` раз с паузой `RETRY_PAUSE_MS`, потом уходит
 * в `failed`; файла нет (`read` вернул null) — сразу в `failed`. `RoomGoneError`
 * из `put` останавливает всю заливку. Чтение и запись — снаружи, поэтому
 * функция чистая и проверяется без браузера.
 */
export async function runUploads(
  targets: UploadTarget[],
  read: (target: UploadTarget) => Promise<Blob | null>,
  opts: UploadOptions,
): Promise<UploadStatus> {
  const status: UploadStatus = { total: targets.length, done: 0, failed: [], pending: new Set() };
  const queue: UploadTarget[] = [];
  for (const target of targets) {
    if (opts.already.has(target.url)) status.done++;
    else {
      queue.push(target);
      status.pending.add(boardSrc(target.url));
    }
  }
  const emit = (): void => opts.onProgress(snapshot(status));
  emit();

  const halted = (): boolean => opts.signal.aborted || status.stopped !== undefined;

  const uploadOne = async (target: UploadTarget): Promise<'done' | 'failed' | 'halted'> => {
    let blob: Blob | null;
    try {
      blob = await read(target);
    } catch {
      blob = null;
    }
    if (!blob) return 'failed';
    for (let attempt = 0; ; attempt++) {
      if (halted()) return 'halted';
      try {
        await opts.put(target.url, blob);
        return 'done';
      } catch (error) {
        if (error instanceof RoomGoneError) {
          status.stopped ??= error.message;
          return 'halted';
        }
        if (attempt >= UPLOAD_RETRIES) return 'failed';
        if (!(await pause(RETRY_PAUSE_MS, opts.signal))) return 'halted';
      }
    }
  };

  const worker = async (): Promise<void> => {
    while (!halted()) {
      const target = queue.shift();
      if (!target) return;
      const outcome = await uploadOne(target);
      if (outcome === 'halted') return;
      status.pending.delete(boardSrc(target.url));
      if (outcome === 'done') status.done++;
      else status.failed.push(target.url);
      emit();
    }
  };

  const workers = Math.max(1, Math.min(opts.concurrency, queue.length));
  await Promise.all(Array.from({ length: workers }, worker));
  if (status.stopped !== undefined) emit();
  return snapshot(status);
}
