import { describe, it, expect } from 'vitest';
import { STORAGE_BUDGET_BYTES, type ComposeResponse, type Pack, type PackResponse, type PacksListResponse, type StorageUsage } from '@svoyak/shared';
import { World } from '../testing/world.js';

// Сайт в памяти: запросы уходят прямо в обработчик API, без сети.
const world = new World();
const base = 'http://svoyak.test';
const fetch = world.fetch;


const createPack = async (title = 'Мой пак'): Promise<Pack> => {
  const response = await fetch(`${base}/api/packs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const body = (await response.json()) as PackResponse;
  return body.pack;
};

describe('REST редактора', () => {
  it('создаёт пак с заготовкой раунда и финала', async () => {
    const pack = await createPack('Новогодний');
    expect(pack.id).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(pack.title).toBe('Новогодний');
    expect(pack.rounds.length).toBeGreaterThan(0);
    expect(pack.final.themes.length).toBeGreaterThan(0);
  });

  it('созданный пак виден в списке', async () => {
    const pack = await createPack('В списке');
    const response = await fetch(`${base}/api/packs`);
    const body = (await response.json()) as PacksListResponse;
    expect(body.packs.some((candidate) => candidate.id === pack.id)).toBe(true);
  });

  it('сохраняет пак целиком и читает обратно', async () => {
    const pack = await createPack();
    const updated: Pack = { ...pack, title: 'Переименованный' };
    updated.rounds[0]!.themes[0]!.title = 'Космос';

    const save = await fetch(`${base}/api/packs/${pack.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pack: updated }),
    });
    expect(save.status).toBe(200);

    const read = await fetch(`${base}/api/packs/${pack.id}`);
    const body = (await read.json()) as PackResponse;
    expect(body.pack.title).toBe('Переименованный');
    expect(body.pack.rounds[0]?.themes[0]?.title).toBe('Космос');
  });

  it('недоделанный пак сохраняется, но в ответе перечислены проблемы', async () => {
    const pack = await createPack();

    const response = await fetch(`${base}/api/packs/${pack.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pack }),
    });
    expect(response.status).toBe(200);

    const body = (await response.json()) as { issues: Array<{ level: string; message: string }> };
    // У заготовки ещё нет текстов вопросов — это ожидаемые ошибки, а не отказ.
    expect(body.issues.some((issue) => issue.level === 'error')).toBe(true);
  });

  it('пак без раундов и финала не принимается вовсе', async () => {
    const pack = await createPack();
    const response = await fetch(`${base}/api/packs/${pack.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pack: { title: 'Мусор' } }),
    });
    expect(response.status).toBe(400);
  });

  it('идентификатор с обходом каталога отвергается', async () => {
    const response = await fetch(`${base}/api/packs/..%2F..%2Fetc%2Fpasswd`);
    expect(response.status).toBe(404);
  });

  it('нельзя сохранить пак под чужим идентификатором из тела запроса', async () => {
    const first = await createPack('Первый');
    const second = await createPack('Второй');

    await fetch(`${base}/api/packs/${first.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pack: { ...second, title: 'Подмена' } }),
    });

    const read = await fetch(`${base}/api/packs/${second.id}`);
    const body = (await read.json()) as PackResponse;
    expect(body.pack.title).toBe('Второй');
  });

  it('удаляет пак', async () => {
    const pack = await createPack();
    const removed = await fetch(`${base}/api/packs/${pack.id}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);

    const read = await fetch(`${base}/api/packs/${pack.id}`);
    expect(read.status).toBe(404);
  });

  it('вместе с паком удаляет и его медиа', async () => {
    const pack = await createPack();
    await fetch(`${base}/api/packs/${pack.id}`, { method: 'DELETE' });
    expect(world.mediaDeleted).toContain(pack.id);
  });

  it('медиа, на которое ссылается копия пака, остаётся', async () => {
    // Импорт JSON создаёт новый пак, но ссылки на медиа ведут в папку оригинала.
    const original = await createPack('Оригинал');
    const copy = await createPack('Копия');
    const firstQuestion = copy.rounds[0]?.themes[0]?.questions[0];
    if (!firstQuestion) throw new Error('в заготовке нет вопроса');
    firstQuestion.media = { kind: 'image', src: `/uploads/${original.id}/shared.png` };
    await fetch(`${base}/api/packs/${copy.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pack: copy }),
    });

    await fetch(`${base}/api/packs/${original.id}`, { method: 'DELETE' });
    expect(world.mediaDeleted).not.toContain(original.id);
  });
});

describe('перенос в облако целиком', () => {
  const importPack = (pack: unknown) =>
    fetch(`${base}/api/packs/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pack }),
    });

  it('import keeps id', async () => {
    const local: Pack = { ...(await createPack('Локальный')), id: 'local-pack-7' };
    const response = await importPack(local);
    expect(response.status).toBe(201);
    const body = (await response.json()) as PackResponse;
    expect(body.pack.id).toBe('local-pack-7');
    expect(body.pack.createdAt).toBe(local.createdAt);

    const read = await fetch(`${base}/api/packs/local-pack-7`);
    expect(read.status).toBe(200);
  });

  it('import 409 on existing id', async () => {
    const existing = await createPack('Уже в облаке');
    const response = await importPack(existing);
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Такой пак уже в облаке');
  });

  it('import 400 on unsafe id', async () => {
    const pack = await createPack('Опасный');
    const response = await importPack({ ...pack, id: '../x' });
    expect(response.status).toBe(400);
  });
});

describe('загрузка медиа', () => {
  const upload = (packId: string, type: string, body: Uint8Array | string) =>
    fetch(`${base}/api/packs/${packId}/media`, { method: 'PUT', headers: { 'content-type': type }, body });

  it('картинка сохраняется и получает ссылку внутри пака', async () => {
    const pack = await createPack();
    const response = await upload(pack.id, 'image/png', new Uint8Array([1, 2, 3]));
    expect(response.status).toBe(201);
    const { media } = (await response.json()) as { media: { kind: string; src: string } };
    const { src } = media;
    expect(media.kind).toBe('image');
    expect(src).toMatch(new RegExp(`^/uploads/${pack.id}/[\\w-]+\\.png$`));
    expect(world.mediaPut.get(src.replace('/uploads/', ''))).toBe('image/png');
  });

  it('при заполненном облаке отказывает до записи', async () => {
    const pack = await createPack();
    const stored = world.mediaPut.size;
    world.library.recordMedia('чужой-пак', STORAGE_BUDGET_BYTES);
    const response = await fetch(`${base}/api/packs/${pack.id}/media`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png', 'content-length': '3' },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(response.status).toBe(413);
    expect(await response.text()).toContain('В облаке нет места');
    expect(world.mediaPut.size).toBe(stored);
    world.library.releaseSpace('чужой-пак');
  });

  it('загруженные байты попадают в учёт, а удаление пака их возвращает', async () => {
    const usage = async () => ((await (await fetch(`${base}/api/storage`)).json()) as StorageUsage).usedBytes;
    const pack = await createPack();
    const before = await usage();
    await upload(pack.id, 'image/png', new Uint8Array([1, 2, 3]));
    expect(await usage()).toBe(before + 3);
    await fetch(`${base}/api/packs/${pack.id}`, { method: 'DELETE' });
    expect(await usage()).toBe(before);
  });

  it('чужой тип файла не принимается', async () => {
    const pack = await createPack();
    const response = await upload(pack.id, 'text/html', '<script></script>');
    expect(response.status).toBe(415);
  });

  it('в несуществующий пак не загрузить', async () => {
    const response = await upload('нет-такого', 'image/png', new Uint8Array([1]));
    expect(response.status).toBe(404);
  });
});

/** Наполняет пак темами: сборке игры нужно из чего выбирать. */
async function packWithThemes(title: string, themeTitles: string[]): Promise<Pack> {
  const created = await createPack(title);
  const filled: Pack = {
    ...created,
    rounds: [
      {
        id: `${created.id}-r1`,
        title: 'Первый раунд',
        themes: themeTitles.map((themeTitle, index) => ({
          id: `${created.id}-t${index + 1}`,
          title: themeTitle,
          questions: [100, 200, 300, 400, 500].map((price, questionIndex) => ({
            id: `${created.id}-t${index + 1}-q${questionIndex + 1}`,
            price,
            type: 'normal' as const,
            text: `вопрос ${questionIndex + 1}`,
            answer: `ответ ${questionIndex + 1}`,
            altAnswers: [],
          })),
        })),
      },
    ],
    final: {
      themes: [
        {
          id: `${created.id}-f1`,
          title: `Финал ${title}`,
          question: { id: `${created.id}-f1-q`, text: 'финал', answer: 'ответ', altAnswers: [] },
        },
      ],
    },
  };
  await fetch(`${base}/api/packs/${created.id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pack: filled }),
  });
  return filled;
}

const compose = async (body: unknown): Promise<Response> =>
  fetch(`${base}/api/compose`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('готовность пака к игре', () => {
  it('пустой пак помечен как непригодный, заполненный — как готовый', async () => {
    const blank = await createPack('Пустой');
    const ready = await packWithThemes('Готовый', ['Тема']);

    const list = (await (await fetch(`${base}/api/packs`)).json()) as PacksListResponse;
    const find = (id: string) => list.packs.find((pack) => pack.id === id);

    expect(find(blank.id)?.playable).toBe(false);
    expect(find(ready.id)?.playable).toBe(true);
  });
});

describe('сборка игры', () => {
  it('собирает состав из выбранных паков и возвращает названия тем', async () => {
    const first = await packWithThemes('Кино', ['Режиссёры', 'Оскар', 'Актёры']);
    const second = await packWithThemes('Музыка', ['Рок', 'Поп', 'Хип-хоп']);

    const response = await compose({
      packIds: [first.id, second.id],
      rounds: 2,
      themesPerRound: 3,
      finalThemes: 2,
      seed: 5,
    });
    const body = (await response.json()) as ComposeResponse;

    expect(response.status).toBe(200);
    expect(body.recipe.rounds).toHaveLength(2);
    expect(body.rounds[0]).toHaveLength(3);
    expect(body.final).toHaveLength(2);
    expect(body.rounds.flat().every((theme) => theme.title.length > 0)).toBe(true);
    expect(body.seed).toBe(5);
  });

  it('на тот же seed отдаёт тот же состав', async () => {
    const pack = await packWithThemes('Космос', ['Планеты', 'Звёзды', 'Луна', 'Марс']);
    const request = { packIds: [pack.id], rounds: 2, themesPerRound: 2, finalThemes: 1, seed: 99 };

    const first = (await (await compose(request)).json()) as ComposeResponse;
    const second = (await (await compose(request)).json()) as ComposeResponse;

    expect(second.recipe).toEqual(first.recipe);
  });

  it('объясняет нехватку тем понятным текстом', async () => {
    const pack = await packWithThemes('Мало', ['Одна']);

    const response = await compose({
      packIds: [pack.id],
      rounds: 3,
      themesPerRound: 4,
      finalThemes: 1,
    });
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(400);
    expect(body.error).toMatch(/не хватает тем/i);
  });

  it('отвергает запрос без паков', async () => {
    const response = await compose({ packIds: [], rounds: 2, themesPerRound: 3, finalThemes: 2 });
    expect(response.status).toBe(400);
  });

  it('отвергает бессмысленные числа', async () => {
    const pack = await packWithThemes('Числа', ['А', 'Б', 'В', 'Г']);
    const response = await compose({
      packIds: [pack.id],
      rounds: 0,
      themesPerRound: 3,
      finalThemes: 2,
    });
    expect(response.status).toBe(400);
  });
});
