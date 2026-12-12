import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { Pack } from '@svoyak/shared';
import { readSvoyak, writeSvoyak } from './svoyakFile';

const pack = (): Pack => ({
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
            { id: 'q1', price: 100, type: 'normal', text: 'Q', answer: 'A', altAnswers: [], media: { kind: 'image', src: '/api/media/abc.png' } },
          ],
        },
      ],
    },
  ],
  final: { themes: [{ id: 'f1', title: 'Ф', question: { id: 'fq', text: 'Q', answer: 'A', altAnswers: [] } }] },
});

describe('.svoyak', () => {
  it('круговой обмен сохраняет пак и байты', async () => {
    const blob = await writeSvoyak(pack(), [{ src: '/api/media/abc.png', blob: new Blob([new Uint8Array([1, 2, 3])]) }]);
    const read = readSvoyak(new Uint8Array(await blob.arrayBuffer()));
    const src = read.pack.rounds[0]?.themes[0]?.questions[0]?.media?.src as string;
    expect(src).toBe('media/abc.png');
    expect([...(read.files.get(src) as Uint8Array)]).toEqual([1, 2, 3]);
    expect(read.pack.id).toBe('p1');
  });

  it('мусор, пак без pack.json и format из будущего — ошибка', () => {
    const text = 'Это не пак Свояка или он из более новой версии';
    expect(() => readSvoyak(new Uint8Array([1, 2, 3]))).toThrow(text);
    expect(() => readSvoyak(zipSync({ 'a.txt': strToU8('x') }))).toThrow(text);
    expect(() => readSvoyak(zipSync({ 'pack.json': strToU8(JSON.stringify({ ...pack(), format: 2 })) }))).toThrow(text);
  });

  it('чужие пути в архиве игнорируются', () => {
    const bytes = zipSync({
      'pack.json': strToU8(JSON.stringify({ ...pack(), format: 1 })),
      'media/ok.png': new Uint8Array([1]),
      'media/../evil.png': new Uint8Array([2]),
      'media/sub/x.png': new Uint8Array([3]),
      '../evil': new Uint8Array([4]),
      'media/.hidden': new Uint8Array([5]),
    });
    expect([...readSvoyak(bytes).files.keys()]).toEqual(['media/ok.png']);
  });
});
