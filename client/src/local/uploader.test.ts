import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UploadTarget } from '@svoyak/shared';
import { RoomGoneError, failedNames, mediaTypeFor, runUploads, type UploadStatus } from './uploader';

const target = (file: string, space = 'tmp-1'): UploadTarget => ({ packId: 'p1', file, url: `/api/uploads/${space}/${file}` });

const blob = (): Blob => new Blob(['x'], { type: 'image/jpeg' });

function options(put: (url: string, data: Blob) => Promise<void>, already: string[] = []) {
  const progress: UploadStatus[] = [];
  return {
    progress,
    opts: {
      concurrency: 3,
      already: new Set(already),
      put,
      onProgress: (status: UploadStatus) => progress.push(status),
      signal: new AbortController().signal,
    },
  };
}

describe('заливка медиа', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('uploader пропускает already, повторяет упавший файл 3 раза и отдаёт failed', async () => {
    const targets = [target('a.jpg'), target('x.jpg'), target('y.jpg')];
    const calls = new Map<string, number>();
    const put = vi.fn(async (url: string) => {
      const count = (calls.get(url) ?? 0) + 1;
      calls.set(url, count);
      if (url.endsWith('x.jpg') && count <= 2) throw new Error('сеть');
      if (url.endsWith('y.jpg')) throw new Error('сеть');
    });
    const { opts, progress } = options(put, [targets[0]!.url]);

    const running = runUploads(targets, async () => blob(), opts);
    await vi.runAllTimersAsync();
    const result = await running;

    expect(calls.has(targets[0]!.url)).toBe(false);
    expect(calls.get(targets[1]!.url)).toBe(3);
    // Первая попытка и ещё три повтора.
    expect(calls.get(targets[2]!.url)).toBe(4);
    expect(result.total).toBe(3);
    expect(result.done).toBe(2);
    expect(result.failed).toEqual([targets[2]!.url]);
    expect(result.pending.size).toBe(0);
    // Сначала оба незалитых файла ждут — с адресами табло, без /api.
    expect([...progress[0]!.pending]).toEqual(['/uploads/tmp-1/x.jpg', '/uploads/tmp-1/y.jpg']);
    expect(progress[0]!.done).toBe(1);
  });

  it('между повторами — пауза 2 с', async () => {
    let attempts = 0;
    const put = vi.fn(async () => {
      attempts++;
      if (attempts === 1) throw new Error('сеть');
    });
    const { opts } = options(put);
    const running = runUploads([target('a.jpg')], async () => blob(), opts);
    await vi.advanceTimersByTimeAsync(1999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);
    expect((await running).done).toBe(1);
  });

  it('uploader соблюдает concurrency 3', async () => {
    const targets = Array.from({ length: 7 }, (_, index) => target(`f${index}.jpg`));
    let inFlight = 0;
    let peak = 0;
    const release: Array<() => void> = [];
    const put = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          inFlight++;
          peak = Math.max(peak, inFlight);
          release.push(() => {
            inFlight--;
            resolve();
          });
        }),
    );
    const { opts } = options(put);
    const running = runUploads(targets, async () => blob(), opts);

    for (let round = 0; round < 10; round++) {
      await vi.advanceTimersByTimeAsync(0);
      release.splice(0).forEach((done) => done());
    }
    const result = await running;
    expect(peak).toBe(3);
    expect(put).toHaveBeenCalledTimes(7);
    expect(result.done).toBe(7);
  });

  it('файл пропал из папки (read вернул null) → failed, остальные залиты', async () => {
    const targets = [target('a.jpg'), target('gone.jpg'), target('c.jpg')];
    const put = vi.fn(async () => undefined);
    const { opts } = options(put);
    const running = runUploads(targets, async (t) => (t.file === 'gone.jpg' ? null : blob()), opts);
    await vi.runAllTimersAsync();
    const result = await running;
    expect(result.failed).toEqual([targets[1]!.url]);
    expect(result.done).toBe(2);
    expect(put).toHaveBeenCalledTimes(2);
  });

  it('комната закрыта (410) — заливка останавливается без повторов', async () => {
    const targets = Array.from({ length: 6 }, (_, index) => target(`f${index}.jpg`));
    const put = vi.fn(async () => {
      throw new RoomGoneError('Комната уже закрыта');
    });
    const { opts } = options(put);
    const running = runUploads(targets, async () => blob(), { ...opts, concurrency: 1 });
    await vi.runAllTimersAsync();
    const result = await running;
    expect(put).toHaveBeenCalledTimes(1);
    expect(result.stopped).toBe('Комната уже закрыта');
    expect(result.done).toBe(0);
  });

  it('отмена сигналом — новые файлы не начинаются', async () => {
    const controller = new AbortController();
    const targets = Array.from({ length: 5 }, (_, index) => target(`f${index}.jpg`));
    const put = vi.fn(async () => {
      controller.abort();
    });
    const { opts } = options(put);
    const running = runUploads(targets, async () => blob(), { ...opts, concurrency: 1, signal: controller.signal });
    await vi.runAllTimersAsync();
    const result = await running;
    expect(put).toHaveBeenCalledTimes(1);
    expect(result.done).toBe(1);
    expect(result.pending.size).toBe(4);
  });
});

describe('тип файла для заливки', () => {
  it('берёт тип файла, а без него — по расширению', () => {
    expect(mediaTypeFor('a.png', 'image/png')).toBe('image/png');
    expect(mediaTypeFor('a.jpeg', '')).toBe('image/jpeg');
    expect(mediaTypeFor('a.MP3', '')).toBe('audio/mpeg');
    expect(mediaTypeFor('a.bin', '')).toBe('application/octet-stream');
  });
});

describe('что не загрузилось — по-человечески', () => {
  it('показывает исходные имена, а не имена в облаке; одинаковые имена — с названием пака', () => {
    const targets: UploadTarget[] = [
      { packId: 'p1', file: 'кот.jpg', url: '/api/uploads/tmp-1/0f3a.jpg' },
      { packId: 'p1', file: 'pic.png', url: '/api/uploads/tmp-1/9b1c.png' },
      { packId: 'p2', file: 'pic.png', url: '/api/uploads/tmp-1/77aa.png' },
      { packId: 'p2', file: 'ok.png', url: '/api/uploads/tmp-1/1234.png' },
    ];
    const titles = new Map([['p1', 'Первый'], ['p2', 'Второй']]);
    expect(failedNames(['/api/uploads/tmp-1/0f3a.jpg'], targets, titles)).toEqual(['кот.jpg']);
    expect(failedNames(['/api/uploads/tmp-1/9b1c.png', '/api/uploads/tmp-1/77aa.png'], targets, titles)).toEqual([
      'pic.png («Первый»)',
      'pic.png («Второй»)',
    ]);
    // Адрес, которого нет среди целей, не теряется молча.
    expect(failedNames(['/api/uploads/tmp-1/zzz.png'], targets, titles)).toEqual(['zzz.png']);
  });
});
