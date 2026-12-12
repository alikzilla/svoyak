import { describe, expect, it } from 'vitest';
import { isSafeId, mediaTypeInfo } from './media.js';

describe('mediaTypeInfo', () => {
  it('знает типы медиа и не принимает ключи прототипа', () => {
    expect(mediaTypeInfo('image/png')).toEqual({ kind: 'image', extension: '.png' });
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'text/html']) {
      expect(mediaTypeInfo(key)).toBeUndefined();
    }
  });
});

describe('isSafeId', () => {
  it('пропускает только буквы, цифры, «-» и «_» до 120 символов', () => {
    expect(isSafeId('0b8f2c1e-5d4a-4c3b-9a2f-1e6d7c8b9a0f')).toBe(true);
    expect(isSafeId('siq-0a1b')).toBe(true);
    for (const bad of ['', '../x', 'a b', 'a.b', 'пак', 'a'.repeat(121)]) expect(isSafeId(bad)).toBe(false);
  });
});
