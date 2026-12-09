import { describe, it, expect } from 'vitest';
import { generateRoomCode, isRoomCode } from './roomCode.js';

describe('generateRoomCode', () => {
  it('выдаёт код из шести цифр без ведущего нуля', () => {
    for (let i = 0; i < 500; i += 1) expect(generateRoomCode()).toMatch(/^[1-9]\d{5}$/);
  });

  it('коды разные', () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateRoomCode()));
    expect(codes.size).toBeGreaterThan(190);
  });
});

describe('isRoomCode', () => {
  it('пропускает только шесть цифр', () => {
    expect(isRoomCode('123456')).toBe(true);
    expect(isRoomCode('1234')).toBe(false);
    expect(isRoomCode('12345a')).toBe(false);
    expect(isRoomCode('../../x')).toBe(false);
  });
});
