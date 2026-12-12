import { describe, expect, it } from 'vitest';
import { collectMediaRefs, type Media, type Pack } from '@svoyak/shared';
import { listLocalPacks, readLocalMedia, readLocalPack, writeLocalPack } from '../local/localPacks';
import { memoryFs, putFile } from '../local/testing/memoryFs';
import { LeftoverCloudCopyError, retryOverLeftover, toCloud, toDevice, type CloudApi, type TransferDeps } from './transfer';

const pack = (id: string, title: string, srcs: string[]): Pack => ({
  id,
  title,
  createdAt: 1,
  updatedAt: 1,
  rounds: [
    {
      id: 'r1',
      title: 'Раунд',
      themes: [
        {
          id: 't1',
          title: 'Тема',
          questions: srcs.map((src, index) => ({
            id: `q${index}`,
            price: 100 * (index + 1),
            type: 'normal' as const,
            text: 'Q',
            answer: 'A',
            altAnswers: [],
            media: { kind: 'image', src } satisfies Media,
          })),
        },
      ],
    },
  ],
  final: { themes: [{ id: 'f1', title: 'Ф', question: { id: 'fq', text: 'Q', answer: 'A', altAnswers: [] } }] },
});

/** Облако в памяти: паки и файлы `/uploads/<id>/<f>`, как отдаёт сервер. */
function fakeCloud(options: { failUploadAt?: number; failFetchAt?: number; failRemove?: boolean } = {}) {
  const packs = new Map<string, Pack>();
  const files = new Map<string, Blob>();
  let uploads = 0;
  let fetches = 0;
  const notFound = () => Object.assign(new Error('Пак не найден'), { status: 404 });

  const api: CloudApi = {
    async fetchPack(id) {
      const found = packs.get(id);
      if (!found) throw notFound();
      return structuredClone(found);
    },
    async importPack(incoming) {
      if (packs.has(incoming.id)) throw Object.assign(new Error('Такой пак уже в облаке'), { status: 409 });
      if ('format' in incoming) throw new Error('format не должен уходить в облако');
      packs.set(incoming.id, structuredClone(incoming));
      return structuredClone(incoming);
    },
    async savePack(next) {
      if (!packs.has(next.id)) throw notFound();
      packs.set(next.id, structuredClone(next));
      return { pack: structuredClone(next) };
    },
    async uploadMedia(packId, blob, type) {
      uploads++;
      if (uploads === options.failUploadAt) throw new Error('В облаке нет места: нужно 1 МБ, свободно 0 МБ');
      if (!packs.has(packId)) throw notFound();
      const src = `/uploads/${packId}/${crypto.randomUUID()}.${type.split('/')[1]}`;
      files.set(src, blob);
      return { kind: 'image', src };
    },
    async removePack(id) {
      if (options.failRemove) throw new TypeError('Failed to fetch');
      packs.delete(id);
      for (const src of files.keys()) if (src.startsWith(`/uploads/${id}/`)) files.delete(src);
    },
  };

  const fetchFn = async (src: string, init?: RequestInit): Promise<Response> => {
    if (init?.method !== 'HEAD') {
      fetches++;
      if (fetches === options.failFetchAt) throw new TypeError('Failed to fetch');
    }
    const blob = files.get(src);
    if (!blob) return new Response(null, { status: 404 });
    return new Response(init?.method === 'HEAD' ? null : blob, {
      status: 200,
      headers: { 'content-type': blob.type },
    });
  };

  return { api, packs, files, fetch: fetchFn, options };
}

async function localPack(root: FileSystemDirectoryHandle, folder: string, value: Pack, media: string[]) {
  for (const name of media) await putFile(root, `${folder}/media/${name}`, `bytes of ${name}`);
  await writeLocalPack(root, folder, value);
}

function deps(root: FileSystemDirectoryHandle, cloud: ReturnType<typeof fakeCloud>): TransferDeps {
  return { root, cloud: cloud.api, fetch: cloud.fetch };
}

describe('toCloud', () => {
  it('move в облако сохраняет id и удаляет локальную папку после проверки', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    await localPack(root, 'Кино', pack('p1', 'Кино', ['media/a.jpg', 'media/b.png', 'https://ex.com/c.png']), [
      'a.jpg',
      'b.png',
    ]);
    const progress: Array<[number, number]> = [];

    const result = await toCloud(deps(root, cloud), 'Кино', 'move', (done, total) => progress.push([done, total]));

    expect(result.id).toBe('p1');
    expect(result.title).toBe('Кино');
    const stored = cloud.packs.get('p1');
    expect(stored).toBeDefined();
    expect(stored).not.toHaveProperty('format');
    const srcs = [...collectMediaRefs(stored)];
    expect(srcs).toContain('https://ex.com/c.png');
    const uploaded = srcs.filter((src) => !src.startsWith('https:'));
    expect(uploaded).toHaveLength(2);
    for (const src of uploaded) {
      expect(src).toMatch(/^\/uploads\/p1\//);
      expect(cloud.files.has(src)).toBe(true);
    }
    expect(await cloud.files.get(uploaded[0]!)?.text()).toMatch(/^bytes of /);
    expect((await listLocalPacks(root)).packs).toHaveLength(0);
    expect(progress.at(-1)).toEqual([2, 2]);
  });

  it('copy в облако даёт новый id и « (копия)», локальная папка цела', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    await localPack(root, 'Кино', pack('p1', 'Кино', ['media/a.jpg']), ['a.jpg']);

    const result = await toCloud(deps(root, cloud), 'Кино', 'copy');

    expect(result.id).not.toBe('p1');
    expect(result.title).toBe('Кино (копия)');
    expect(cloud.packs.has(result.id)).toBe(true);
    expect(cloud.packs.has('p1')).toBe(false);
    const [src] = [...collectMediaRefs(cloud.packs.get(result.id))];
    expect(src).toMatch(new RegExp(`^/uploads/${result.id}/`));
    const local = await readLocalPack(root, 'Кино');
    expect(local.id).toBe('p1');
    expect(local.title).toBe('Кино');
    expect(await readLocalMedia(root, 'Кино', 'media/a.jpg')).not.toBeNull();
  });

  it('облако заполнено на третьем файле: облачный пак удалён, локальный цел', async () => {
    const root = memoryFs();
    const cloud = fakeCloud({ failUploadAt: 3 });
    const srcs = ['media/a.jpg', 'media/b.jpg', 'media/c.jpg', 'media/d.jpg'];
    await localPack(root, 'Кино', pack('p1', 'Кино', srcs), ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);

    await expect(toCloud(deps(root, cloud), 'Кино', 'move')).rejects.toThrow('В облаке нет места');

    expect(cloud.packs.size).toBe(0);
    expect(cloud.files.size).toBe(0);
    const { packs } = await listLocalPacks(root);
    expect(packs).toHaveLength(1);
    expect(packs[0]).toMatchObject({ folder: 'Кино', status: 'ok' });
    expect(await readLocalPack(root, 'Кино')).toEqual(pack('p1', 'Кино', srcs));
  });

  it('move в облако, где такой id уже есть: ошибка сервера, облачный пак не тронут, локальный цел', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    const existing = pack('p1', 'Уже в облаке', []);
    cloud.packs.set('p1', existing);
    await localPack(root, 'Кино', pack('p1', 'Кино', ['media/a.jpg']), ['a.jpg']);

    await expect(toCloud(deps(root, cloud), 'Кино', 'move')).rejects.toThrow('Такой пак уже в облаке');

    expect(cloud.packs.get('p1')).toEqual(existing);
    expect((await listLocalPacks(root)).packs).toHaveLength(1);
  });

  it('файла из media/ нет: облачный пак удалён, локальный цел', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    await localPack(root, 'Кино', pack('p1', 'Кино', ['media/a.jpg', 'media/gone.jpg']), ['a.jpg']);

    await expect(toCloud(deps(root, cloud), 'Кино', 'move')).rejects.toThrow('media/gone.jpg');

    expect(cloud.packs.size).toBe(0);
    expect((await listLocalPacks(root)).packs).toHaveLength(1);
  });
});

describe('toCloud: прерванный перенос', () => {
  const srcs = ['media/a.jpg', 'media/b.jpg', 'media/c.jpg'];

  it('если недоделанную копию убрать не удалось, ошибка говорит об этом', async () => {
    const root = memoryFs();
    const cloud = fakeCloud({ failUploadAt: 2, failRemove: true });
    await localPack(root, 'Кино', pack('p1', 'Кино', srcs), ['a.jpg', 'b.jpg', 'c.jpg']);

    const error = (await toCloud(deps(root, cloud), 'Кино', 'move').catch((cause: unknown) => cause)) as Error;

    expect(error.message).toContain('В облаке нет места');
    expect(error.message).toContain('недоделанная копия');
    expect(cloud.packs.has('p1')).toBe(true);
    expect((await listLocalPacks(root)).packs).toHaveLength(1);
  });

  it('повтор узнаёт недоделанную копию, удаляет её и переносит заново', async () => {
    const root = memoryFs();
    const cloud = fakeCloud({ failUploadAt: 2, failRemove: true });
    await localPack(root, 'Кино', pack('p1', 'Кино', srcs), ['a.jpg', 'b.jpg', 'c.jpg']);
    await toCloud(deps(root, cloud), 'Кино', 'move').catch(() => undefined);
    cloud.options.failRemove = false;
    const halfUploaded = [...cloud.files.keys()];
    expect(halfUploaded).toHaveLength(1);

    const again = await toCloud(deps(root, cloud), 'Кино', 'move').catch((cause: unknown) => cause);
    expect(again).toBeInstanceOf(LeftoverCloudCopyError);
    expect((again as LeftoverCloudCopyError).packId).toBe('p1');
    // Копия не тронута, пока ведущий не согласился её удалить.
    expect(cloud.packs.has('p1')).toBe(true);

    const result = await retryOverLeftover(deps(root, cloud), 'Кино');

    expect(result.id).toBe('p1');
    const stored = [...collectMediaRefs(cloud.packs.get('p1'))];
    expect(stored).toHaveLength(3);
    for (const src of stored) expect(cloud.files.has(src)).toBe(true);
    for (const src of halfUploaded) expect(cloud.files.has(src)).toBe(false);
    expect((await listLocalPacks(root)).packs).toHaveLength(0);
  });

  it('готовый облачный пак с тем же id копией не считается и не удаляется', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    const existing = pack('p1', 'Уже в облаке', ['/uploads/p1/x.jpg']);
    cloud.packs.set('p1', existing);
    await localPack(root, 'Кино', pack('p1', 'Кино', ['media/a.jpg']), ['a.jpg']);

    const error = await toCloud(deps(root, cloud), 'Кино', 'move').catch((cause: unknown) => cause);
    expect(error).not.toBeInstanceOf(LeftoverCloudCopyError);
    await expect(retryOverLeftover(deps(root, cloud), 'Кино')).rejects.toThrow('Такой пак уже в облаке');

    expect(cloud.packs.get('p1')).toEqual(existing);
    expect((await listLocalPacks(root)).packs).toHaveLength(1);
  });
});

describe('toDevice', () => {
  it('на устройство: /uploads/<чужой id>/f и внешний URL', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    cloud.packs.set('c1', pack('c1', 'Облачный', ['/uploads/other/f.jpg', 'https://ex.com/a.png']));
    cloud.files.set('/uploads/other/f.jpg', new Blob(['jpeg bytes'], { type: 'image/jpeg' }));

    const { folder, pack: written } = await toDevice(deps(root, cloud), 'c1', 'copy');

    expect(written.id).not.toBe('c1');
    expect(written.title).toBe('Облачный (копия)');
    const local = await readLocalPack(root, folder);
    expect(local).toEqual(written);
    expect([...collectMediaRefs(local)].sort()).toEqual(['https://ex.com/a.png', 'media/f.jpg']);
    expect(await (await readLocalMedia(root, folder, 'media/f.jpg'))?.text()).toBe('jpeg bytes');
    expect(cloud.packs.has('c1')).toBe(true);
  });

  it('move на устройство сохраняет id и удаляет облачный пак после проверки', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    cloud.packs.set('c1', pack('c1', 'Облачный', ['/uploads/c1/a.jpg', '/uploads/c1/b.jpg', '/uploads/c1/a.jpg']));
    cloud.files.set('/uploads/c1/a.jpg', new Blob(['a'], { type: 'image/jpeg' }));
    cloud.files.set('/uploads/c1/b.jpg', new Blob(['b'], { type: 'image/jpeg' }));
    const progress: Array<[number, number]> = [];

    const { folder, pack: written } = await toDevice(deps(root, cloud), 'c1', 'move', (done, total) =>
      progress.push([done, total]),
    );

    expect(written.id).toBe('c1');
    expect(written.title).toBe('Облачный');
    expect(cloud.packs.size).toBe(0);
    expect([...collectMediaRefs(await readLocalPack(root, folder))].sort()).toEqual(['media/a.jpg', 'media/b.jpg']);
    expect(progress.at(-1)).toEqual([2, 2]);
  });

  it('имена файлов в папке не повторяются, небезопасное имя заменяется', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    cloud.packs.set('c1', pack('c1', 'Облачный', ['/uploads/x/f.jpg', '/uploads/y/F.jpg', '/uploads/z/.hidden']));
    cloud.files.set('/uploads/x/f.jpg', new Blob(['1'], { type: 'image/jpeg' }));
    cloud.files.set('/uploads/y/F.jpg', new Blob(['2'], { type: 'image/jpeg' }));
    cloud.files.set('/uploads/z/.hidden', new Blob(['3'], { type: 'image/png' }));

    const { folder, pack: written } = await toDevice(deps(root, cloud), 'c1', 'copy');

    const srcs = written.rounds[0]!.themes[0]!.questions.map((question) => question.media!.src);
    expect(srcs[0]).toBe('media/f.jpg');
    expect(srcs[1]).not.toBe('media/F.jpg');
    expect(srcs[1]!.toLowerCase()).not.toBe('media/f.jpg');
    expect(srcs[2]).toMatch(/^media\/[0-9a-f-]{36}\.png$/);
    const texts = await Promise.all(srcs.map(async (src) => (await readLocalMedia(root, folder, src))?.text()));
    expect(texts).toEqual(['1', '2', '3']);
  });

  it('обрыв скачивания: недописанная папка удалена, облачный пак цел', async () => {
    const root = memoryFs();
    const cloud = fakeCloud({ failFetchAt: 2 });
    const original = pack('c1', 'Облачный', ['/uploads/c1/a.jpg', '/uploads/c1/b.jpg', '/uploads/c1/c.jpg']);
    cloud.packs.set('c1', original);
    for (const name of ['a', 'b', 'c']) cloud.files.set(`/uploads/c1/${name}.jpg`, new Blob([name], { type: 'image/jpeg' }));

    await expect(toDevice(deps(root, cloud), 'c1', 'move')).rejects.toThrow();

    expect([...root.children.keys()]).toEqual([]);
    expect(cloud.packs.get('c1')).toEqual(original);
    expect(cloud.files.size).toBe(3);
  });

  it('файл в облаке не найден: папка удалена, облачный пак цел', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    cloud.packs.set('c1', pack('c1', 'Облачный', ['/uploads/c1/gone.jpg']));

    await expect(toDevice(deps(root, cloud), 'c1', 'move')).rejects.toThrow('/uploads/c1/gone.jpg');

    expect([...root.children.keys()]).toEqual([]);
    expect(cloud.packs.has('c1')).toBe(true);
  });

  it('move на устройство, где пак с тем же id уже есть: понятная ошибка, ничего не тронуто', async () => {
    const root = memoryFs();
    const cloud = fakeCloud();
    cloud.packs.set('c1', pack('c1', 'Облачный', []));
    await localPack(root, 'Старый', pack('c1', 'Старый', []), []);

    await expect(toDevice(deps(root, cloud), 'c1', 'move')).rejects.toThrow('уже есть на устройстве');

    expect(cloud.packs.has('c1')).toBe(true);
    const { packs } = await listLocalPacks(root);
    expect(packs.map((entry) => entry.folder)).toEqual(['Старый']);
  });
});
