import { describe, expect, it } from 'vitest';
import { validatePack, type Pack } from '@svoyak/shared';
import { createLocalPackFolder, listLocalPacks } from '../local/localPacks';
import { memoryFs } from '../local/testing/memoryFs';
import { readSvoyak } from '../local/svoyakFile';
import { createLocalPack, localPackStore, packFile, type PackRef } from './packStore';

const samplePack = (): Pack => ({
  id: 'p1',
  title: 'Тест',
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
          // Без ответа — validatePack найдёт ошибку.
          questions: [{ id: 'q1', price: 100, type: 'normal', text: 'Q', answer: '', altAnswers: [] }],
        },
      ],
    },
  ],
  final: { themes: [{ id: 'f1', title: 'Ф', question: { id: 'fq', text: 'Q', answer: 'A', altAnswers: [] } }] },
});

async function setup(): Promise<{ root: ReturnType<typeof memoryFs>; ref: PackRef }> {
  const root = memoryFs();
  const folder = await createLocalPackFolder(root, 'Тест');
  return { root, ref: { location: 'local', id: 'p1', folder } };
}

describe('localPackStore', () => {
  it('save пишет pack.json и возвращает issues из validatePack', async () => {
    const { root, ref } = await setup();
    const store = localPackStore(root);
    expect(store.location).toBe('local');
    const pack = samplePack();
    const result = await store.save(ref, pack);
    expect(result.issues).toEqual(validatePack(pack));
    expect(result.issues.length).toBeGreaterThan(0);

    const raw = JSON.parse(
      await (await (await (await root.getDirectoryHandle(ref.folder!)).getFileHandle('pack.json')).getFile()).text(),
    );
    expect(raw.format).toBe(1);
    expect(raw.id).toBe('p1');
    expect(await store.load(ref)).toEqual(result.pack);
  });

  it('addMedia кладёт файл в media/, readMedia того же src отдаёт его', async () => {
    const { root, ref } = await setup();
    const store = localPackStore(root);
    const media = await store.addMedia(ref, new Blob(['1234567']), 'image/png');
    expect(media.kind).toBe('image');
    expect(media.src).toMatch(/^media\//);
    const blob = await store.readMedia(ref, media.src);
    expect(blob?.size).toBe(7);
    expect(await store.readMedia(ref, 'media/нет-такого.png')).toBeNull();
  });

  it('remove удаляет папку пака', async () => {
    const { root, ref } = await setup();
    const store = localPackStore(root);
    await store.save(ref, samplePack());
    await store.remove(ref);
    await expect(root.getDirectoryHandle(ref.folder!)).rejects.toThrow();
  });

  it('без папки в ссылке — понятная ошибка', async () => {
    const root = memoryFs();
    await expect(localPackStore(root).load({ location: 'local', id: 'p1' })).rejects.toThrow(/папк/);
  });

  it('createLocalPack заводит папку с заготовкой пака', async () => {
    const root = memoryFs();
    const ref = await createLocalPack(root, 'Новый пак');
    expect(ref.location).toBe('local');
    expect(ref.folder).toBe('Новый пак');
    const { packs } = await listLocalPacks(root);
    expect(packs).toHaveLength(1);
    const entry = packs[0]!;
    expect(entry.status).toBe('ok');
    if (entry.status === 'ok') {
      expect(entry.pack.id).toBe(ref.id);
      expect(entry.pack.rounds[0]?.themes[0]?.questions).toHaveLength(5);
    }
  });

  it('packFile собирает .svoyak с медиа пака и считает ненайденные', async () => {
    const { root, ref } = await setup();
    const store = localPackStore(root);
    const media = await store.addMedia(ref, new Blob(['abc']), 'image/png');
    const pack = samplePack();
    const question = pack.rounds[0]!.themes[0]!.questions[0]!;
    question.media = media;
    question.answerMedia = { kind: 'image', src: 'media/пропал.png' };
    const { blob, missing } = await packFile(store, ref, pack);
    expect(missing).toBe(1);
    const read = readSvoyak(new Uint8Array(await blob.arrayBuffer()));
    expect(read.pack.id).toBe('p1');
    expect([...read.files.values()].map((bytes) => bytes.byteLength)).toEqual([3]);
  });
});
