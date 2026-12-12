import { describe, expect, it } from 'vitest';
import { MAX_MEDIA_BYTES, type GameRecipe, type Media, type Pack, type Question } from '@svoyak/shared';
import { neededLocalMedia } from './gameMedia';

const image = (file: string): Media => ({ kind: 'image', src: `media/${file}` });

const question = (id: string, price: number, media?: Media, answerMedia?: Media): Question => ({
  id,
  price,
  type: 'normal',
  text: 'Q',
  answer: 'A',
  altAnswers: [],
  ...(media ? { media } : {}),
  ...(answerMedia ? { answerMedia } : {}),
});

// Раунд 1: темы A (100 — a.jpg, 200 — b.jpg) и B (c.jpg); раунд 2: тема C (d.jpg); финал F (e.jpg).
const pack: Pack = {
  id: 'p1',
  title: 'Локальный',
  createdAt: 1,
  updatedAt: 1,
  rounds: [
    {
      id: 'r1',
      title: 'Раунд 1',
      themes: [
        { id: 'A', title: 'A', questions: [question('a1', 100, image('a.jpg')), question('a2', 200, image('b.jpg'))] },
        { id: 'B', title: 'B', questions: [question('b1', 100, image('c.jpg'))] },
      ],
    },
    { id: 'r2', title: 'Раунд 2', themes: [{ id: 'C', title: 'C', questions: [question('c1', 200, image('d.jpg'))] }] },
  ],
  final: {
    themes: [{ id: 'F', title: 'F', question: { id: 'fq', text: 'Q', answer: 'A', altAnswers: [], media: image('e.jpg') } }],
  },
};

const sizesOf = (files: Record<string, number>): Map<string, number> =>
  new Map(Object.entries(files).map(([file, bytes]) => [`p1/${file}`, bytes]));

const allSizes = sizesOf({ 'a.jpg': 10, 'b.jpg': 20, 'c.jpg': 30, 'd.jpg': 40, 'e.jpg': 50 });

describe('медиа игры из локальных паков', () => {
  it('берёт только файлы тем рецепта, в порядке игры', () => {
    const recipe: GameRecipe = {
      rounds: [[{ packId: 'p1', themeId: 'B' }, { packId: 'p1', themeId: 'A' }]],
      final: [{ packId: 'p1', themeId: 'F' }],
    };
    const { files, oversized } = neededLocalMedia(recipe, [pack], allSizes);
    expect(files.map((file) => file.file)).toEqual(['c.jpg', 'a.jpg', 'b.jpg', 'e.jpg']);
    expect(files.find((file) => file.file === 'a.jpg')).toEqual({ packId: 'p1', file: 'a.jpg', bytes: 10 });
    expect(files.some((file) => file.file === 'd.jpg')).toBe(false);
    expect(oversized).toEqual([]);
  });

  it('файлы больше 50 МБ — в oversized', () => {
    const recipe: GameRecipe = {
      rounds: [[{ packId: 'p1', themeId: 'A' }]],
      final: [{ packId: 'p1', themeId: 'F' }],
    };
    const sizes = sizesOf({ 'a.jpg': MAX_MEDIA_BYTES + 1, 'b.jpg': MAX_MEDIA_BYTES, 'e.jpg': 5 });
    const { files, oversized } = neededLocalMedia(recipe, [pack], sizes);
    expect(files.map((file) => file.file)).toEqual(['b.jpg', 'e.jpg']);
    expect(oversized).toEqual(['a.jpg']);
  });

  it('облачные темы, медиа ответа и повторы', () => {
    const shared: Pack = {
      ...pack,
      rounds: [
        {
          id: 'r1',
          title: 'Раунд 1',
          themes: [
            {
              id: 'A',
              title: 'A',
              questions: [
                question('a1', 100, image('a.jpg'), image('b.jpg')),
                question('a2', 200, image('a.jpg'), { kind: 'image', src: 'https://example.com/x.jpg' }),
              ],
            },
          ],
        },
      ],
    };
    const recipe: GameRecipe = {
      rounds: [[{ packId: 'cloud', themeId: 'X' }, { packId: 'p1', themeId: 'A' }]],
      final: [{ packId: 'cloud', themeId: 'Y' }],
    };
    const { files } = neededLocalMedia(recipe, [shared], allSizes);
    expect(files.map((file) => file.file)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('файла нет в папке — в заливку не идёт', () => {
    const recipe: GameRecipe = { rounds: [[{ packId: 'p1', themeId: 'A' }]], final: [] };
    const { files, oversized } = neededLocalMedia(recipe, [pack], sizesOf({ 'b.jpg': 20 }));
    expect(files.map((file) => file.file)).toEqual(['b.jpg']);
    expect(oversized).toEqual([]);
  });
});
