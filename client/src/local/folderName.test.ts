import { describe, expect, it } from 'vitest';
import { folderNameFor } from './folderName';

describe('folderNameFor', () => {
  it('чистит запрещённые символы и разводит одинаковые названия', () => {
    expect(folderNameFor('Кино: 90/е?', new Set())).toBe('Кино- 90-е-');
    expect(folderNameFor('Коваль', new Set(['Коваль']))).toBe('Коваль (2)');
    expect(folderNameFor('Коваль', new Set(['Коваль', 'Коваль (2)']))).toBe('Коваль (3)');
  });

  it('регистр и форма юникода не различают названия', () => {
    expect(folderNameFor('коваль', new Set(['Коваль']))).toBe('коваль (2)');
    expect(folderNameFor('Café', new Set(['Cafe\u0301']))).toBe('Café (2)');
  });

  it('пустое название — «Пак», длинное обрезается до 80 символов', () => {
    expect(folderNameFor('   ', new Set())).toBe('Пак');
    expect(folderNameFor('..', new Set())).toBe('Пак');
    expect(folderNameFor('я'.repeat(200), new Set())).toHaveLength(80);
  });

  it('точки в начале снимаются: папку с точкой список паков не покажет', () => {
    expect(folderNameFor('.NET вопросы', new Set())).toBe('NET вопросы');
    expect(folderNameFor('...Многоточие', new Set())).toBe('Многоточие');
    expect(folderNameFor(' . ', new Set())).toBe('Пак');
  });

  it('точки и пробелы в конце снимаются: Windows таких имён не принимает', () => {
    expect(folderNameFor('Что? Где? Когда...', new Set())).toBe('Что- Где- Когда');
    expect(folderNameFor('Итог. ', new Set())).toBe('Итог');
  });

  it('обрезка по символам, а не по половинкам эмодзи', () => {
    const name = folderNameFor('😀'.repeat(100), new Set());
    expect(Array.from(name)).toHaveLength(80);
    expect(name).toBe('😀'.repeat(80));
    expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

