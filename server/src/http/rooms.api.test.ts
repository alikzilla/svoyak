import { describe, it, expect } from 'vitest';
import { STORAGE_BUDGET_BYTES, type CreateRoomResult, type Pack } from '@svoyak/shared';
import { demoClassicPack } from '../packs/demo/classic.js';
import { World } from '../testing/world.js';
import { handleApi } from './api.js';

/** Локальный пак: копия демо-пака со своим id и медиа «из папки». */
const localPack = (id: string): Pack => {
  const pack = structuredClone(demoClassicPack);
  pack.id = id;
  pack.rounds[0]!.themes[0]!.questions[0]!.media = { kind: 'image', src: 'media/a.jpg' };
  pack.rounds[0]!.themes[1]!.questions[0]!.media = { kind: 'video', src: 'media/big.mp4' };
  return pack;
};

const spacesOf = (world: World, kind: string): string[] =>
  world.store
    .list<{ id: string; kind: string }>('spaces')
    .filter((space) => space.kind === kind)
    .map((space) => space.id);

const createRoom = async (world: World, body: unknown): Promise<{ status: number; body: CreateRoomResult & { error?: string } }> => {
  const response = await world.api('POST', '/api/rooms', body);
  return { status: response.status, body: (await response.json()) as CreateRoomResult & { error?: string } };
};

describe('комната с локальными паками', () => {
  it('отдаёт адреса заливки и переписывает ссылки на медиа', async () => {
    const world = new World();
    const { status, body } = await createRoom(world, {
      packId: 'local-1',
      localPacks: [localPack('local-1')],
      localMedia: [{ packId: 'local-1', file: 'a.jpg', bytes: 1000 }],
    });
    expect(status).toBe(201);
    expect(body.uploads).toHaveLength(1);
    const [upload] = body.uploads!;
    expect(upload!.packId).toBe('local-1');
    expect(upload!.file).toBe('a.jpg');
    expect(upload!.url).toMatch(/^\/api\/uploads\/tmp-[\w-]+\/a\.jpg$/);

    const spaceId = upload!.url.split('/')[3]!;
    expect(world.tempSpaces.get(body.code)).toEqual([spaceId]);
    expect(world.library.spaceKind(spaceId)).toBe('temp');

    const pack = world.room(body.code)!.pack;
    const sources = pack.rounds.flatMap((round) =>
      round.themes.flatMap((theme) => theme.questions.map((question) => question.media?.src).filter(Boolean)),
    );
    expect(sources).toContain(`/uploads/${spaceId}/a.jpg`);
    // Файл, который клиент не прислал (больше 50 МБ), ведёт в «нет файла».
    expect(sources).toContain('/uploads/missing/big.mp4');
  });

  it('при нехватке места отвечает 413 и ничего не занимает', async () => {
    const world = new World();
    world.library.recordMedia('cloud-pack', STORAGE_BUDGET_BYTES - 1000);
    const { status, body } = await createRoom(world, {
      packId: 'local-1',
      localPacks: [localPack('local-1')],
      localMedia: [{ packId: 'local-1', file: 'a.jpg', bytes: 5 * 1024 * 1024 }],
    });
    expect(status).toBe(413);
    expect(body.error).toBe('Для игры нужно 5 МБ в облаке, свободно 1 МБ');
    expect(spacesOf(world, 'temp')).toEqual([]);
  });

  it('если комната не создалась, места возвращаются', async () => {
    const world = new World();
    const request = new Request('http://svoyak.test/api/rooms', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packId: 'local-1',
        localPacks: [localPack('local-1')],
        localMedia: [{ packId: 'local-1', file: 'a.jpg', bytes: 1000 }],
      }),
    });
    const response = await handleApi(request, {
      ...world.context(),
      rooms: {
        create: () => Promise.reject(new Error('нет кода')),
      },
    });
    expect(response?.status).toBe(500);
    expect(spacesOf(world, 'temp')).toEqual([]);
  });

  it('рецепт, смешивающий облачный и локальный пак, собирается', async () => {
    const world = new World([demoClassicPack]);
    const local = localPack('local-2');
    const { status, body } = await createRoom(world, {
      recipe: {
        rounds: [
          [
            { packId: demoClassicPack.id, themeId: demoClassicPack.rounds[0]!.themes[2]!.id },
            { packId: 'local-2', themeId: local.rounds[0]!.themes[0]!.id },
          ],
        ],
        final: [{ packId: 'local-2', themeId: local.final.themes[0]!.id }],
      },
      localPacks: [local],
      localMedia: [{ packId: 'local-2', file: 'a.jpg', bytes: 1000 }],
    });
    expect(status).toBe(201);
    const themes = world.room(body.code)!.pack.rounds[0]!.themes;
    expect(themes).toHaveLength(2);
    expect(themes[1]!.questions[0]!.media?.src).toBe(`${body.uploads![0]!.url.slice('/api'.length)}`);
  });

  it('отвергает кривые локальные паки и слишком большие файлы', async () => {
    const world = new World();
    const tooBig = await createRoom(world, {
      packId: 'local-1',
      localPacks: [localPack('local-1')],
      localMedia: [{ packId: 'local-1', file: 'a.jpg', bytes: 51 * 1024 * 1024 }],
    });
    expect(tooBig.status).toBe(400);
    const broken = await createRoom(world, { packId: 'x', localPacks: [{ id: 'x' }] });
    expect(broken.status).toBe(400);
  });
});

describe('заливка во временное пространство', () => {
  const setup = async (): Promise<{ world: World; url: string; spaceId: string }> => {
    const world = new World();
    const { body } = await createRoom(world, {
      packId: 'local-1',
      localPacks: [localPack('local-1')],
      localMedia: [{ packId: 'local-1', file: 'a.jpg', bytes: 3 }],
    });
    const url = body.uploads![0]!.url;
    return { world, url, spaceId: url.split('/')[3]! };
  };

  const put = (world: World, path: string, type = 'image/jpeg'): Promise<Response> =>
    world.fetch(`http://svoyak.test${path}`, {
      method: 'PUT',
      headers: { 'content-type': type },
      body: new Uint8Array([1, 2, 3]),
    });

  it('принимает файл, учитывает байты и отдаёт список залитого', async () => {
    const { world, url, spaceId } = await setup();
    const response = await put(world, url);
    expect(response.status).toBe(201);
    expect(world.mediaPut.get(`${spaceId}/a.jpg`)).toBe('image/jpeg');

    const list = await world.fetch(`http://svoyak.test/api/uploads/${spaceId}`);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ files: ['a.jpg'] });
  });

  it('повторная заливка того же файла не удваивает занятое место', async () => {
    const { world, url } = await setup();
    // Резерв меньше залитого: иначе занятое считалось бы по резерву.
    const big = (path: string): Promise<Response> =>
      world.fetch(`http://svoyak.test${path}`, {
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg' },
        body: new Uint8Array(1000),
      });
    expect((await big(url)).status).toBe(201);
    const once = world.library.storageUsage().usedBytes;
    expect(once).toBe(1000);
    expect((await big(url)).status).toBe(201);
    expect(world.library.storageUsage().usedBytes).toBe(once);
  });

  it('если комнату закрыли посреди заливки, пространство не воскресает', async () => {
    const { world, url, spaceId } = await setup();
    const base = world.context();
    const context = {
      ...base,
      media: {
        ...base.media,
        // Ведущий закрыл комнату, пока файл ещё шёл: комната стёрла пространство.
        put: async (...args: Parameters<typeof base.media.put>) => {
          const result = await base.media.put(...args);
          await base.media.deleteAll(spaceId);
          world.library.releaseSpace(spaceId);
          return result;
        },
      },
    };
    const request = new Request(`http://svoyak.test${url}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: new Uint8Array([1, 2, 3]),
    });
    const response = await handleApi(request, context);
    expect(response?.status).toBe(410);
    expect(world.store.get('spaces', spaceId)).toBeNull();
    expect(world.mediaDeleted.filter((id) => id === spaceId)).toHaveLength(2);
  });

  it('в пространство, которое не временное, не пишет', async () => {
    const { world } = await setup();
    world.library.recordMedia('cloud-pack', 10);
    expect((await put(world, '/api/uploads/cloud-pack/x.jpg')).status).toBe(404);
    expect((await put(world, '/api/uploads/tmp-nope/x.jpg')).status).toBe(404);
  });

  it('проверяет имя и тип файла', async () => {
    const { world, spaceId } = await setup();
    expect((await put(world, `/api/uploads/${spaceId}/${encodeURIComponent('../x.jpg')}`)).status).toBe(400);
    expect((await put(world, `/api/uploads/${spaceId}/x.exe`, 'application/x-msdownload')).status).toBe(415);
  });

  it('без пароля ведущего не пускает', async () => {
    const { world, url } = await setup();
    world.password = 'секрет';
    expect((await put(world, url)).status).toBe(401);
  });
});
