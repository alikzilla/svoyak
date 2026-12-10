import { describe, it, expect } from 'vitest';
import type { GameSummary } from '@svoyak/shared';
import { missingHere, missingPackMessage, playableHere } from './localGames.js';

const summary = (over: Partial<GameSummary>): GameSummary => ({
  id: 'g',
  title: 'Игра',
  createdAt: 1,
  updatedAt: 1,
  roundsCount: 1,
  themesCount: 1,
  finalThemesCount: 1,
  modifiersPerRound: 0,
  missingRefs: 1,
  missingPackIds: ['loc-1'],
  playable: false,
  ...over,
});

describe('сохранённые игры с локальными паками', () => {
  it('играбельна, если все потерянные паки есть в папке', () => {
    expect(playableHere(summary({}), new Set(['loc-1']))).toBe(true);
    expect(playableHere(summary({}), new Set())).toBe(false);
    expect(missingHere(summary({}), new Set())).toEqual(['loc-1']);
  });

  it('готовая игра остаётся готовой', () => {
    expect(playableHere(summary({ playable: true, missingRefs: 0, missingPackIds: [] }), new Set())).toBe(true);
  });

  it('пишет название, а без него id', () => {
    expect(missingPackMessage(['a', 'b'], new Map([['a', 'Мой пак']]))).toBe('Нет пака на этом устройстве: Мой пак, b');
  });
});
