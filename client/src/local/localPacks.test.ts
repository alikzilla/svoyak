import { describe, expect, it } from 'vitest';
import type { Pack } from '@svoyak/shared';
import { addLocalMedia, createLocalPackFolder, listLocalMedia, listLocalPacks, pruneLocalMedia, readLocalMedia, readLocalPack, removeLocalPack, writeLocalPack } from './localPacks';
import { memoryFs, putFile } from './testing/memoryFs';
import { getFolderState, setFolderStore } from './folder';

const samplePack = (title = 'Тест'): Pack => ({
  id: 'p1',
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
          questions: [{ id: 'q1', price: 100, type: 'normal', text: 'Q', answer: 'A', altAnswers: [] }],
        },
      ],
    },
  ],
  final: { themes: [{ id: 'f1', title: 'Ф', question: { id: 'fq', text: 'Q', answer: 'A', altAnswers: [] } }] },
});

describe('локальные паки', () => {
  it('пишет и читает пак, медиа — в media/', async () => {
    const root = memoryFs();
    const folder = await createLocalPackFolder(root, 'Тест');
    const pack = samplePack();
    await writeLocalPack(root, folder, pack);
    expect(await readLocalPack(root, folder)).toEqual(pack);
    const raw = JSON.parse(await (await (await (await root.getDirectoryHandle(folder)).getFileHandle('pack.json')).getFile()).text());
    expect(raw.format).toBe(1);

    const media = await addLocalMedia(root, folder, new Blob(['12345']), 'image/png');
    expect(media.kind).toBe('image');
    expect(media.src).toMatch(/^media\/[^/]+\.png$/);
    const file = await readLocalMedia(root, folder, media.src);
    expect(file?.size).toBe(5);
    expect(await listLocalMedia(root, folder)).toEqual([{ name: media.src.slice(6), bytes: 5 }]);
  });

  it('createLocalPackFolder разводит одинаковые названия', async () => {
    const root = memoryFs();
    expect(await createLocalPackFolder(root, 'Коваль')).toBe('Коваль');
    expect(await createLocalPackFolder(root, 'Коваль')).toBe('Коваль (2)');
  });

  it('одинаковое название в другом регистре не затирает чужой пак', async () => {
    const root = memoryFs();
    const first = await createLocalPackFolder(root, 'Коваль');
    const pack = samplePack('Коваль');
    await writeLocalPack(root, first, pack);
    const second = await createLocalPackFolder(root, 'коваль');
    expect(second.toLowerCase()).not.toBe(first.toLowerCase());
    await writeLocalPack(root, second, samplePack('коваль'));
    expect(await readLocalPack(root, first)).toEqual(pack);
  });

  it('readLocalMedia не выпускает за пределы папки пака', async () => {
    const root = memoryFs();
    const folder = await createLocalPackFolder(root, 'Тест');
    await putFile(root, 'secret.txt', 'x');
    for (const src of ['media/../x', '../secret.txt', '/etc/passwd', 'https://a.b/c.png', 'media/a/b.png', 'pack.json', 'media/missing.png']) {
      expect(await readLocalMedia(root, folder, src)).toBeNull();
    }
  });

  it('битый pack.json и папка без pack.json — broken, остальные паки видны', async () => {
    const root = memoryFs();
    const good = await createLocalPackFolder(root, 'Хороший');
    await writeLocalPack(root, good, samplePack('Хороший'));
    await putFile(root, 'Битый/pack.json', '{oops');
    await putFile(root, 'Пустой/readme.txt', 'x');
    const { packs } = await listLocalPacks(root);
    expect(packs.map((entry) => entry.status).sort()).toEqual(['broken', 'broken', 'ok']);
    const ok = packs.find((entry) => entry.status === 'ok');
    expect(ok?.status === 'ok' && ok.summary.title).toBe('Хороший');
    for (const entry of packs) if (entry.status === 'broken') expect(entry.reason).not.toBe('');
  });

  it('архивы в корне попадают в archives', async () => {
    const root = memoryFs();
    await putFile(root, 'a.siq', 'x');
    await putFile(root, 'b.svoyak', 'x');
    await putFile(root, 'c.txt', 'x');
    const { packs, archives } = await listLocalPacks(root);
    expect(archives.sort()).toEqual(['a.siq', 'b.svoyak']);
    expect(packs).toEqual([]);
  });

  it('оборванная запись не портит pack.json', async () => {
    const root = memoryFs();
    const folder = await createLocalPackFolder(root, 'Тест');
    const pack = samplePack();
    await writeLocalPack(root, folder, pack);
    const handle = await (await root.getDirectoryHandle(folder)).getFileHandle('pack.json');
    const writable = await handle.createWritable();
    await writable.write('{"half');
    await writable.abort();
    expect(await readLocalPack(root, folder)).toEqual(pack);
  });

  it('pruneLocalMedia удаляет неиспользуемые файлы, removeLocalPack — папку', async () => {
    const root = memoryFs();
    const folder = await createLocalPackFolder(root, 'Тест');
    const used = await addLocalMedia(root, folder, new Blob(['a']), 'image/png');
    await addLocalMedia(root, folder, new Blob(['b']), 'audio/mpeg');
    const pack = samplePack();
    pack.rounds[0]!.themes[0]!.questions[0]!.media = used;
    expect(await pruneLocalMedia(root, folder, pack)).toBe(1);
    expect(await listLocalMedia(root, folder)).toHaveLength(1);
    await removeLocalPack(root, folder);
    expect((await listLocalPacks(root)).packs).toEqual([]);
  });

  it('getFolderState: сохранённая ручка без разрешения → needs-permission', async () => {
    const root = memoryFs();
    root.permission = 'prompt';
    let stored: FileSystemDirectoryHandle | undefined = root;
    setFolderStore({ get: async () => stored, set: async (h) => void (stored = h), clear: async () => void (stored = undefined) });
    expect(await getFolderState()).toEqual({ status: 'needs-permission', name: 'root' });
    root.permission = 'granted';
    expect((await getFolderState()).status).toBe('ready');
    stored = undefined;
    expect((await getFolderState()).status).toBe('none');
  });
});
