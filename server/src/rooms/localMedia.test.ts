import { describe, it, expect } from 'vitest';
import type { Pack } from '@svoyak/shared';
import { planSpaces, rewriteLocalPacks } from './localMedia.js';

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
    const [rewritten] = rewriteLocalPacks([pack], new Map([['p/a.jpg', 'tmp-1']]));
    const questions = rewritten!.rounds[0]!.themes[0]!.questions;
    expect(questions[0]!.media?.src).toBe('/uploads/tmp-1/a.jpg');
    expect(questions[1]!.media?.src).toBe('/uploads/missing/b.mp4');
    expect(questions[2]!.media?.src).toBe('https://example.com/c.jpg');
    // Исходный пак не тронут.
    expect(pack.rounds[0]!.themes[0]!.questions[0]!.media?.src).toBe('media/a.jpg');
  });
});
