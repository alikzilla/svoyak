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
    // Имя в облаке своё: исходное могло бы совпасть у двух паков или не пройти в адрес.
    expect(upload!.url).toMatch(/^\/api\/uploads\/tmp-[\w-]+\/[\w-]+\.jpg$/);

    const spaceId = upload!.url.split('/')[3]!;
    expect(world.tempSpaces.get(body.code)).toEqual([spaceId]);
    expect(world.library.spaceKind(spaceId)).toBe('temp');

    const pack = world.room(body.code)!.pack;
    const sources = pack.rounds.flatMap((round) =>
      round.themes.flatMap((theme) => theme.questions.map((question) => question.media?.src).filter(Boolean)),
    );
    expect(sources).toContain(upload!.url.slice('/api'.length));
    // Файл, который клиент не прислал (больше 50 МБ), ведёт в «нет файла».
    expect(sources).toContain('/uploads/missing/big.mp4');
  });

  it('игра с локальным паком: без пака на устройстве — отказ, с ним — 201', async () => {
    const world = new World();
    const pack = localPack('loc-1');
    const theme = pack.rounds[0]!.themes[0]!;
    world.library.saveGame({
      id: 'g-local',
      title: 'С устройства',
      createdAt: 1,
      updatedAt: 1,
      recipe: {
        rounds: [[{ packId: 'loc-1', themeId: theme.id }]],
        final: [{ packId: 'loc-1', themeId: pack.final.themes[0]!.id }],
      },
      modifiers: { perRound: 0, kinds: [] },
    });
    expect((await createRoom(world, { gameId: 'g-local' })).status).toBe(400);
    const { status } = await createRoom(world, { gameId: 'g-local', localPacks: [pack], localMedia: [] });
    expect(status).toBe(201);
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
    expect(body.error).toBe('Для игры нужно 5 МБ в облаке, свободно 1 МБ. Удалите облачный пак или уберите темы из игры');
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
    const response = await handleApi(await world.withLogin(request), {
      ...world.context(),
      rooms: {
        create: () => Promise.reject(new Error('нет кода')),
      },
    });
    expect(response?.status).toBe(500);
    expect(spacesOf(world, 'temp')).toEqual([]);
  });

  it('если резерв упал посреди списка, уже занятые места возвращаются', async () => {
    const world = new World();
    const reserve = world.library.reserveSpace.bind(world.library);
    let calls = 0;
    world.library.reserveSpace = (spaceId: string, bytes: number) => {
      calls += 1;
      if (calls === 2) throw new Error('библиотека перезапустилась');
      reserve(spaceId, bytes);
    };
    // 20 файлов по 50 МБ не влезают в одно пространство (900 МБ) — их два.
    const localMedia = Array.from({ length: 20 }, (_, i) => ({ packId: 'local-1', file: `f${i}.jpg`, bytes: 50 * 1024 * 1024 }));
    const response = await world.api('POST', '/api/rooms', { packId: 'local-1', localPacks: [localPack('local-1')], localMedia });
    expect(response.status).toBe(500);
    expect(calls).toBe(2);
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

  it('файл с кириллицей, пробелами и «(2)» получает адрес заливки', async () => {
    const world = new World();
    const pack = localPack('local-1');
    const original = 'Кот в мешке (2).jpg';
    pack.rounds[0]!.themes[0]!.questions[0]!.media = { kind: 'image', src: `media/${original}` };
    const { status, body } = await createRoom(world, {
      packId: 'local-1',
      localPacks: [pack],
      localMedia: [{ packId: 'local-1', file: original, bytes: 1000 }],
    });
    expect(status).toBe(201);
    expect(body.uploads).toHaveLength(1);
    const [upload] = body.uploads!;
    expect(upload!.file).toBe(original);
    expect(upload!.url).toMatch(/^\/api\/uploads\/tmp-[\w-]+\/[\w-]+\.jpg$/);
    const src = world.room(body.code)!.pack.rounds[0]!.themes[0]!.questions[0]!.media?.src;
    expect(src).toBe(upload!.url.slice('/api'.length));
    // Адрес сервера проходит в заливку как есть.
    const put = await world.fetch(`http://svoyak.test${upload!.url}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(put.status).toBe(201);
  });

  it('одинаковые имена в двух локальных паках не затирают друг друга', async () => {
    const world = new World();
    const first = localPack('local-a');
    const second = localPack('local-b');
    second.rounds[0]!.themes[2]!.questions[0]!.media = { kind: 'image', src: 'media/a.jpg' };
    const { status, body } = await createRoom(world, {
      recipe: {
        rounds: [
          [
            { packId: 'local-a', themeId: first.rounds[0]!.themes[0]!.id },
            { packId: 'local-b', themeId: second.rounds[0]!.themes[2]!.id },
          ],
        ],
        final: [{ packId: 'local-b', themeId: second.final.themes[0]!.id }],
      },
      localPacks: [first, second],
      localMedia: [
        { packId: 'local-a', file: 'a.jpg', bytes: 1000 },
        { packId: 'local-b', file: 'a.jpg', bytes: 1000 },
      ],
    });
    expect(status).toBe(201);
    const urls = new Map(body.uploads!.map((target) => [target.packId, target.url]));
    expect(urls.size).toBe(2);
    expect(urls.get('local-a')).not.toBe(urls.get('local-b'));
    const themes = world.room(body.code)!.pack.rounds[0]!.themes;
    expect(themes[0]!.questions[0]!.media?.src).toBe(urls.get('local-a')!.slice('/api'.length));
    expect(themes[1]!.questions[0]!.media?.src).toBe(urls.get('local-b')!.slice('/api'.length));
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
  const setup = async (): Promise<{ world: World; url: string; spaceId: string; name: string }> => {
    const world = new World();
    const { body } = await createRoom(world, {
      packId: 'local-1',
      localPacks: [localPack('local-1')],
      localMedia: [{ packId: 'local-1', file: 'a.jpg', bytes: 3 }],
    });
    const url = body.uploads![0]!.url;
    return { world, url, spaceId: url.split('/')[3]!, name: url.split('/')[4]! };
  };

  const put = (world: World, path: string, type = 'image/jpeg'): Promise<Response> =>
    world.fetch(`http://svoyak.test${path}`, {
      method: 'PUT',
      headers: { 'content-type': type },
      body: new Uint8Array([1, 2, 3]),
    });

  it('принимает файл, учитывает байты и отдаёт список залитого', async () => {
    const { world, url, spaceId, name } = await setup();
    const response = await put(world, url);
    expect(response.status).toBe(201);
    expect(world.mediaPut.get(`${spaceId}/${name}`)).toBe('image/jpeg');

    const list = await world.fetch(`http://svoyak.test/api/uploads/${spaceId}`);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ files: [name] });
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
    const response = await handleApi(await world.withLogin(request), context);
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

  it('без входа в аккаунт не пускает', async () => {
    const { world, url } = await setup();
    world.autoLogin = false;
    expect((await put(world, url)).status).toBe(401);
  });
});

describe('модификаторы при создании комнаты', () => {
  it('состав из мастера приносит свой план модификаторов', async () => {
    const world = new World();
    const pack = localPack('mods-1');
    const { status, body } = await createRoom(world, {
      packId: 'mods-1',
      localPacks: [pack],
      localMedia: [],
      modifiers: { perRound: 2, kinds: ['jackpot', 'double'] },
    });
    expect(status).toBe(201);
    const state = world.room(body.code)!;
    expect(state.modifierPlan).toEqual({ perRound: 2, kinds: ['jackpot', 'double'] });
    expect(Object.values(state.modifierCells).length).toBeGreaterThan(0);
  });

  it('без поля — как раньше, без модификаторов', async () => {
    const world = new World();
    const { body } = await createRoom(world, { packId: 'm-2', localPacks: [localPack('m-2')], localMedia: [] });
    expect(world.room(body.code)!.modifierPlan).toEqual({ perRound: 0, kinds: [] });
  });

  it('кривой план отклоняется', async () => {
    const world = new World();
    const bad = await createRoom(world, {
      packId: 'm-3',
      localPacks: [localPack('m-3')],
      modifiers: { perRound: 99, kinds: ['jackpot'] },
    });
    expect(bad.status).toBe(400);
    const unknown = await createRoom(world, {
      packId: 'm-3',
      localPacks: [localPack('m-3')],
      modifiers: { perRound: 1, kinds: ['телепортация'] },
    });
    expect(unknown.status).toBe(400);
  });
});
