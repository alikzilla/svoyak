import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { Pack } from '@svoyak/shared';
import { listLocalMedia, readLocalPack } from './localPacks';
import { memoryFs, putFile } from './testing/memoryFs';
import { readPackFile, unpackArchive } from './unpack';
import { writeSvoyak } from './svoyakFile';

const pack = (src?: string): Pack => ({
  id: 'p1',
  title: 'Тест',
  createdAt: 1,
  updatedAt: 1,
  rounds: [
    {
      id: 'r1',
      title: 'Р',
      themes: [
        {
          id: 't1',
          title: 'Т',
          questions: [
            { id: 'q1', price: 100, type: 'normal', text: 'Q', answer: 'A', altAnswers: [], ...(src ? { media: { kind: 'image' as const, src } } : {}) },
          ],
        },
      ],
    },
  ],
  final: { themes: [{ id: 'f1', title: 'Ф', question: { id: 'fq', text: 'Q', answer: 'A', altAnswers: [] } }] },
});

async function withArchive(bytes: Uint8Array, name = 'a.svoyak') {
  const root = memoryFs();
  await putFile(root, name, bytes);
  return root;
}

const siqBytes = (title = 'Пак'): Uint8Array =>
  zipSync({
    'content.xml': strToU8(
      `<package name="${title}" version="4" xmlns="http://vladimirkhil.com/ngpackage/4.0"><rounds><round name="Р"><themes><theme name="Т"><questions><question price="100"><scenario><atom>Q</atom></scenario><right><answer>A</answer></right></question></questions></theme></themes></round></rounds></package>`,
    ),
  });

describe('unpackArchive', () => {
  it('.siq не оставляет заглушку siq-import: даже первая распаковка получает свой id', async () => {
    const root = await withArchive(siqBytes(), 'c.siq');
    const first = await unpackArchive(root, 'c.siq', new Set());
    const second = await unpackArchive(root, 'c.siq', new Set());
    expect(first.pack.id).not.toBe('siq-import');
    expect(first.pack.id).not.toBe('');
    expect(second.pack.id).not.toBe(first.pack.id);
    expect((await readLocalPack(root, first.folder)).id).toBe(first.pack.id);
  });

  it('id сохраняется без конфликта, меняется при конфликте', async () => {
    const blob = await writeSvoyak(pack('x/a.png'), [{ src: 'x/a.png', blob: new Blob(['abc']) }]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const root = await withArchive(bytes);
    const first = await unpackArchive(root, 'a.svoyak', new Set());
    expect(first.pack.id).toBe('p1');
    expect(await listLocalMedia(root, first.folder)).toEqual([{ name: 'a.png', bytes: 3 }]);
    expect((await readLocalPack(root, first.folder)).id).toBe('p1');
    const second = await unpackArchive(root, 'a.svoyak', new Set(['p1']));
    expect(second.pack.id).not.toBe('p1');
    expect(second.folder).not.toBe(first.folder);
    await root.getFileHandle('a.svoyak');
  });

  it('id, который облако не примет, заменяется новым', async () => {
    for (const bad of ['../x', 'с пробелом', 'a'.repeat(121), 'id.with.dots']) {
      const blob = await writeSvoyak({ ...pack(), id: bad }, []);
      const root = await withArchive(new Uint8Array(await blob.arrayBuffer()));
      const { pack: unpacked, folder } = await unpackArchive(root, 'a.svoyak', new Set());
      expect(unpacked.id).not.toBe(bad);
      expect(unpacked.id).toMatch(/^[a-zA-Z0-9_-]{1,120}$/);
      expect((await readLocalPack(root, folder)).id).toBe(unpacked.id);
    }
  });

  it('файл больше 50 МБ пишется, но даёт предупреждение', async () => {
    const bytes = zipSync({
      'pack.json': strToU8(JSON.stringify({ format: 1, ...pack('media/big.mp4') })),
      'media/big.mp4': [new Uint8Array(51 * 1024 * 1024), { level: 0 }],
    });
    const root = await withArchive(bytes);
    const result = await unpackArchive(root, 'a.svoyak', new Set());
    expect(result.warnings.join()).toContain('больше 50 МБ');
    expect((await listLocalMedia(root, result.folder))[0]?.name).toBe('big.mp4');
  });

  it('мусорный архив — ошибка, папка не остаётся', async () => {
    const root = await withArchive(new Uint8Array([1, 2, 3]));
    await expect(unpackArchive(root, 'a.svoyak', new Set())).rejects.toThrow('Это не пак Свояка или он из более новой версии');
    const names: string[] = [];
    for await (const [n] of root.entries()) names.push(n);
    expect(names).toEqual(['a.svoyak']);
  });

  it('.siq: имена файлов безопасны, src согласован', async () => {
    const xml = `<package name="Пак" version="4" xmlns="http://vladimirkhil.com/ngpackage/4.0"><rounds><round name="Р"><themes><theme name="Т"><questions><question price="100"><scenario><atom type="image">@%D0%BA.png</atom></scenario><right><answer>A</answer></right></question></questions></theme></themes></round></rounds></package>`;
    const bytes = zipSync({ 'content.xml': strToU8(xml), 'Images/к.png': new Uint8Array([1, 2]) });
    const root = await withArchive(bytes, 'b.siq');
    const result = await unpackArchive(root, 'b.siq', new Set());
    const media = result.pack.rounds[0]?.themes[0]?.questions[0]?.media;
    expect(media?.src).toBe('media/к.png');
    expect((await listLocalMedia(root, result.folder)).map((m) => m.name)).toEqual(['к.png']);
  });
});

describe('readPackFile — пак из файла только для игры', () => {
  it('.siq получает id по содержимому: тот же файл — тот же id, другой — другой', async () => {
    const one = await readPackFile('a.siq', siqBytes('Один'));
    const again = await readPackFile('копия.siq', siqBytes('Один'));
    const other = await readPackFile('b.siq', siqBytes('Другой'));
    expect(one.pack.id).toMatch(/^siq-[0-9a-f]{16}$/);
    expect(again.pack.id).toBe(one.pack.id);
    expect(other.pack.id).not.toBe(one.pack.id);
  });

  it('.svoyak сохраняет свой id', async () => {
    const blob = await writeSvoyak(pack(), []);
    const read = await readPackFile('a.svoyak', new Uint8Array(await blob.arrayBuffer()));
    expect(read.pack.id).toBe('p1');
  });
});
