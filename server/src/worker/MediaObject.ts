import { DurableObject } from 'cloudflare:workers';
import { MAX_MEDIA_BYTES } from '../http/api.js';
import type { Env } from './env.js';

/** Файл режем на куски: строка SQLite в Durable Object — до 8 МБ. */
const CHUNK_BYTES = 2 * 1024 * 1024;

interface FileRow {
  type: string;
  size: number;
  chunks: number;
}

/** Разбор заголовка Range: только один диапазон `bytes=a-b`, `bytes=a-` или `bytes=-n`. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const [, from, to] = match;
  let start: number;
  let end: number;
  if (from === '' && to === '') return 'invalid';
  if (from === '') {
    const suffix = Number(to);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(from);
    end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  return { start, end };
}

/**
 * Картинки, звук и видео одного пака. Бесплатный Cloudflare даёт хранилище
 * Durable Objects без привязки карты, поэтому файлы живут здесь, кусками в
 * SQLite. Отдаём с поддержкой Range: без неё Safari на iPhone не играет видео.
 */
export class MediaObject extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS files (
      name TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      size INTEGER NOT NULL,
      chunks INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS chunks (
      name TEXT NOT NULL,
      idx INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (name, idx)
    )`);
  }

  /** Сколько байт занимают файлы пака. */
  totalBytes(): number {
    const row = this.sql.exec<{ total: number }>('SELECT COALESCE(SUM(size), 0) AS total FROM files').toArray()[0];
    return row?.total ?? 0;
  }

  /** Удалить все файлы пака. */
  async deleteAll(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname.slice(1));
    if (!/^[\w.-]{1,120}$/.test(name)) return new Response('Not found', { status: 404 });

    if (request.method === 'PUT') return this.store(name, request);
    if (request.method === 'GET' || request.method === 'HEAD') return this.serve(name, request);
    return new Response('Method not allowed', { status: 405 });
  }

  private async store(name: string, request: Request): Promise<Response> {
    const type = request.headers.get('content-type') ?? 'application/octet-stream';
    if (!request.body) return new Response('Нет файла', { status: 400 });

    const reader = request.body.getReader();
    let buffer = new Uint8Array(CHUNK_BYTES);
    let filled = 0;
    let size = 0;
    let index = 0;
    const flush = (): void => {
      if (filled === 0) return;
      this.sql.exec('INSERT OR REPLACE INTO chunks (name, idx, data) VALUES (?, ?, ?)', name, index, buffer.slice(0, filled));
      index += 1;
      filled = 0;
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_MEDIA_BYTES) throw new Error(`Файл больше ${MAX_MEDIA_BYTES / 1024 / 1024} МБ`);
        let offset = 0;
        while (offset < value.byteLength) {
          const take = Math.min(CHUNK_BYTES - filled, value.byteLength - offset);
          buffer.set(value.subarray(offset, offset + take), filled);
          filled += take;
          offset += take;
          if (filled === CHUNK_BYTES) {
            flush();
            buffer = new Uint8Array(CHUNK_BYTES);
          }
        }
      }
      flush();
    } catch (cause) {
      this.sql.exec('DELETE FROM chunks WHERE name = ?', name);
      return new Response(cause instanceof Error ? cause.message : 'Файл не принят', { status: 413 });
    }

    this.sql.exec('INSERT OR REPLACE INTO files (name, type, size, chunks) VALUES (?, ?, ?, ?)', name, type, size, index);
    return new Response(String(size), { status: 201 });
  }

  private serve(name: string, request: Request): Response {
    const file = this.sql.exec<{ type: string; size: number; chunks: number }>(
      'SELECT type, size, chunks FROM files WHERE name = ?',
      name,
    ).toArray()[0] as FileRow | undefined;
    if (!file) return new Response('Not found', { status: 404 });

    const headers = new Headers({
      'content-type': file.type,
      'accept-ranges': 'bytes',
      // Имена файлов случайные и не меняются: браузер может хранить их вечно.
      'cache-control': 'public, max-age=31536000, immutable',
      etag: `"${name}"`,
    });

    if (request.headers.get('if-none-match') === `"${name}"`) return new Response(null, { status: 304, headers });

    const range = parseRange(request.headers.get('range'), file.size);
    if (range === 'invalid') {
      headers.set('content-range', `bytes */${file.size}`);
      return new Response(null, { status: 416, headers });
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? file.size - 1;
    headers.set('content-length', String(end - start + 1));
    if (range) headers.set('content-range', `bytes ${start}-${end}/${file.size}`);
    const status = range ? 206 : 200;
    if (request.method === 'HEAD' || file.size === 0) return new Response(null, { status, headers });

    const sql = this.sql;
    let chunk = Math.floor(start / CHUNK_BYTES);
    const lastChunk = Math.floor(end / CHUNK_BYTES);
    // Кусок за куском по мере чтения: пятьдесят мегабайт видео не держим в памяти разом.
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunk > lastChunk) {
          controller.close();
          return;
        }
        const row = sql
          .exec<{ data: ArrayBuffer }>('SELECT data FROM chunks WHERE name = ? AND idx = ?', name, chunk)
          .toArray()[0];
        if (!row) {
          controller.error(new Error('Файл повреждён'));
          return;
        }
        const bytes = new Uint8Array(row.data);
        const chunkStart = chunk * CHUNK_BYTES;
        const from = Math.max(0, start - chunkStart);
        const to = Math.min(bytes.byteLength, end - chunkStart + 1);
        controller.enqueue(bytes.subarray(from, to));
        chunk += 1;
      },
    });
    // Поток известной длины: без неё ответ уходит «кусками», и Safari
    // отказывается проигрывать звук и видео.
    const fixed = new FixedLengthStream(end - start + 1);
    void body.pipeTo(fixed.writable).catch(() => {});
    return new Response(fixed.readable, { status, headers });
  }
}
