import { describe, it, expect } from 'vitest';
import type { Pack } from '@svoyak/shared';
import { isLocalFileName, placeUploads, placementKey, planSpaces, rewriteLocalPacks, uploadName } from './localMedia.js';

const pack: Pack = {
  id: 'p',
  title: 'Локальный',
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
          questions: [
            { id: 'q1', price: 100, type: 'normal', text: 'а', answer: 'о', altAnswers: [], media: { kind: 'image', src: 'media/a.jpg' } },
            { id: 'q2', price: 200, type: 'normal', text: 'б', answer: 'о', altAnswers: [], media: { kind: 'video', src: 'media/b.mp4' } },
            { id: 'q3', price: 300, type: 'normal', text: 'в', answer: 'о', altAnswers: [], media: { kind: 'image', src: 'https://example.com/c.jpg' } },
          ],
        },
      ],
    },
  ],
  final: { themes: [] },
};

describe('временные медиа локальных паков', () => {
  it('раскладывает файлы по пространствам до 900 МБ', () => {
    const mb = 1_000_000;
    const files = [400, 400, 300, 50].map((n, i) => ({ packId: 'p', file: `f${i}.jpg`, bytes: n * mb }));
    let n = 0;
    const spaces = planSpaces(files, () => `tmp-${++n}`);
    expect(spaces.map((s) => s.files.map((f) => f.file))).toEqual([['f0.jpg', 'f1.jpg'], ['f2.jpg', 'f3.jpg']]);
    expect(spaces.map((s) => s.spaceId)).toEqual(['tmp-1', 'tmp-2']);
    expect(spaces.map((s) => s.bytes)).toEqual([800 * mb, 350 * mb]);
  });

  it('без файлов пространств нет', () => {
    expect(planSpaces([], () => 'tmp-x')).toEqual([]);
  });

  it('переписывает media/ на пространство, остальное — на missing', () => {
    const [rewritten] = rewriteLocalPacks([pack], new Map([[placementKey('p', 'a.jpg'), '/uploads/tmp-1/u1.jpg']]));
    const questions = rewritten!.rounds[0]!.themes[0]!.questions;
    expect(questions[0]!.media?.src).toBe('/uploads/tmp-1/u1.jpg');
    expect(questions[1]!.media?.src).toBe('/uploads/missing/b.mp4');
    expect(questions[2]!.media?.src).toBe('https://example.com/c.jpg');
    // Исходный пак не тронут.
    expect(pack.rounds[0]!.themes[0]!.questions[0]!.media?.src).toBe('media/a.jpg');
  });

  it('имя в облаке своё, расширение — только знакомое', () => {
    expect(uploadName('Кот в мешке (2).JPG', () => 'u1')).toBe('u1.jpg');
    expect(uploadName('звук.mp3', () => 'u2')).toBe('u2.mp3');
    expect(uploadName('фото.jpeg', () => 'u3')).toBe('u3');
    expect(uploadName('без расширения', () => 'u4')).toBe('u4');
  });

  it('пропускает любое имя одним безопасным сегментом', () => {
    expect(isLocalFileName('Кот в мешке (2).jpg')).toBe(true);
    expect(isLocalFileName('a.jpg')).toBe(true);
    expect(isLocalFileName('')).toBe(false);
    expect(isLocalFileName('.hidden.jpg')).toBe(false);
    expect(isLocalFileName('../x.jpg')).toBe(false);
    expect(isLocalFileName('a/b.jpg')).toBe(false);
    expect(isLocalFileName('a\\b.jpg')).toBe(false);
    expect(isLocalFileName('a\u0000.jpg')).toBe(false);
    expect(isLocalFileName(`${'я'.repeat(252)}.jpg`)).toBe(false);
    expect(isLocalFileName(`${'я'.repeat(251)}.jpg`)).toBe(true);
  });

  it('одинаковые имена из двух паков ведут на разные адреса, каждый пак — на свой', () => {
    const second: Pack = { ...structuredClone(pack), id: 'q' };
    let n = 0;
    const spaces = planSpaces(
      [
        { packId: 'p', file: 'a.jpg', bytes: 10 },
        { packId: 'q', file: 'a.jpg', bytes: 10 },
      ],
      () => 'tmp-1',
    );
    const { placement, uploads } = placeUploads(spaces, () => `u${++n}`);
    expect(uploads).toEqual([
      { packId: 'p', file: 'a.jpg', url: '/api/uploads/tmp-1/u1.jpg' },
      { packId: 'q', file: 'a.jpg', url: '/api/uploads/tmp-1/u2.jpg' },
    ]);
    const [p, q] = rewriteLocalPacks([pack, second], placement);
    expect(p!.rounds[0]!.themes[0]!.questions[0]!.media?.src).toBe('/uploads/tmp-1/u1.jpg');
    expect(q!.rounds[0]!.themes[0]!.questions[0]!.media?.src).toBe('/uploads/tmp-1/u2.jpg');
  });

  it('кириллическое имя с пробелами переписывается на адрес заливки', () => {
    const local: Pack = structuredClone(pack);
    local.rounds[0]!.themes[0]!.questions[0]!.media = { kind: 'image', src: 'media/Кот в мешке (2).jpg' };
    const spaces = planSpaces([{ packId: 'p', file: 'Кот в мешке (2).jpg', bytes: 10 }], () => 'tmp-1');
    const { placement, uploads } = placeUploads(spaces, () => 'u1');
    expect(uploads).toEqual([{ packId: 'p', file: 'Кот в мешке (2).jpg', url: '/api/uploads/tmp-1/u1.jpg' }]);
    const [rewritten] = rewriteLocalPacks([local], placement);
    expect(rewritten!.rounds[0]!.themes[0]!.questions[0]!.media?.src).toBe('/uploads/tmp-1/u1.jpg');
  });

  it('ссылка на незалитый файл с кириллицей экранируется', () => {
    const local: Pack = structuredClone(pack);
    local.rounds[0]!.themes[0]!.questions[0]!.media = { kind: 'image', src: 'media/Кот (2).jpg' };
    const [rewritten] = rewriteLocalPacks([local], new Map());
    expect(rewritten!.rounds[0]!.themes[0]!.questions[0]!.media?.src).toBe(
      `/uploads/missing/${encodeURIComponent('Кот (2).jpg')}`,
    );
  });
});
