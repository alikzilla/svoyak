import { describe, it, expect, vi } from 'vitest';

// В тестах нет среды Cloudflare: базовый класс объекта — простая заглушка.
vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      public ctx: unknown,
      public env: unknown,
    ) {}
  },
}));

const { MediaObject } = await import('./MediaObject.js');

/** SQLite объекта в памяти: ровно те запросы, что шлёт MediaObject при записи. */
function fakeSql() {
  const files = new Map<string, { type: string; size: number; chunks: number }>();
  const chunks = new Map<string, Uint8Array>();
  const rows = <T>(list: T[]) => ({ toArray: () => list });
  const exec = (query: string, ...args: unknown[]) => {
    const q = query.replace(/\s+/g, ' ').trim();
    if (q.startsWith('CREATE TABLE') || q.startsWith('INSERT INTO meta')) return rows([]);
    if (q.startsWith('INSERT OR REPLACE INTO chunks')) {
      chunks.set(`${args[0] as string}#${args[1] as number}`, args[2] as Uint8Array);
      return rows([]);
    }
    if (q.startsWith('INSERT OR REPLACE INTO files')) {
      files.set(args[0] as string, { type: args[1] as string, size: args[2] as number, chunks: args[3] as number });
      return rows([]);
    }
    if (q.startsWith('SELECT size FROM files')) {
      const file = files.get(args[0] as string);
      return rows(file ? [{ size: file.size }] : []);
    }
    if (q.startsWith('SELECT type, size, chunks FROM files')) {
      const file = files.get(args[0] as string);
      return rows(file ? [file] : []);
    }
    if (q.startsWith('SELECT name FROM files')) return rows([...files.keys()].sort().map((name) => ({ name })));
    if (q.startsWith('DELETE FROM chunks WHERE name = ?')) {
      for (const key of chunks.keys()) if (key.startsWith(`${args[0] as string}#`)) chunks.delete(key);
      return rows([]);
    }
    if (q.startsWith('DELETE FROM files WHERE name = ?')) {
      files.delete(args[0] as string);
      return rows([]);
    }
    throw new Error(`неизвестный запрос: ${q}`);
  };
  return { exec, files, chunks };
}

const makeObject = () => {
  const sql = fakeSql();
  const ctx = { storage: { sql, getAlarm: async () => 1, setAlarm: async () => {} } };
  return { sql, media: new MediaObject(ctx as never, {} as never) };
};

const put = (media: InstanceType<typeof MediaObject>, name: string, body: ReadableStream<Uint8Array>) =>
  media.fetch(
    new Request(`http://media/${name}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body,
      duplex: 'half',
    } as RequestInit),
  );

const streamOf = (bytes: number) => new Blob([new Uint8Array(bytes)]).stream();

const brokenStream = () =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(10));
      controller.error(new Error('связь оборвалась'));
    },
  });

describe('MediaObject: запись файла', () => {
  it('упавшая перезаливка стирает и куски, и запись о файле', async () => {
    const { sql, media } = makeObject();
    expect((await put(media, 'a.png', streamOf(100))).status).toBe(201);
    expect(media.list()).toEqual(['a.png']);

    expect((await put(media, 'a.png', brokenStream())).status).toBe(413);
    // Иначе список и докачка считали бы файл залитым, а отдать его было бы нечем.
    expect(media.list()).toEqual([]);
    expect(sql.chunks.size).toBe(0);
  });
});

describe('MediaObject: отдача файла', () => {
  it('браузер не угадывает тип и не исполняет файл как страницу', async () => {
    const { media } = makeObject();
    await put(media, 'a.png', streamOf(100));
    const response = await media.fetch(new Request('http://media/a.png', { method: 'HEAD' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe('sandbox');
  });
});
