import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, GAME_LIMITS, MODIFIER_KINDS } from '@svoyak/shared';
import { RULES_PRESETS, countThemes, fitSize, presetById } from './presets.js';

describe('fitSize', () => {
  const classic = { rounds: 2, themesPerRound: 5, finalThemes: 3 };

  it('большой пак берёт размер пресета как есть', () => {
    expect(fitSize(classic, { themes: 12, finalThemes: 7 })).toEqual(classic);
  });

  it('тем чуть меньше — раунды те же, тем в них поменьше', () => {
    expect(fitSize(classic, { themes: 8, finalThemes: 3 })).toEqual({ rounds: 2, themesPerRound: 4, finalThemes: 3 });
    expect(fitSize(classic, { themes: 6, finalThemes: 3 })).toEqual({ rounds: 2, themesPerRound: 3, finalThemes: 3 });
  });

  it('на два раунда по три темы не хватает — остаётся один раунд', () => {
    expect(fitSize(classic, { themes: 5, finalThemes: 3 })).toEqual({ rounds: 1, themesPerRound: 5, finalThemes: 3 });
  });

  it('тем меньше, чем на раунд, — раунд поменьше', () => {
    expect(fitSize(classic, { themes: 3, finalThemes: 1 })).toEqual({ rounds: 1, themesPerRound: 3, finalThemes: 1 });
  });

  it('без тем собрать нечего', () => {
    expect(fitSize(classic, { themes: 0, finalThemes: 3 })).toBeNull();
    expect(fitSize(classic, { themes: 5, finalThemes: 0 })).toBeNull();
  });

  it('никогда не просит больше тем, чем есть', () => {
    for (let themes = 1; themes <= 20; themes += 1) {
      for (const preset of RULES_PRESETS) {
        const size = fitSize(preset.size, { themes, finalThemes: 2 })!;
        expect(size.rounds * size.themesPerRound).toBeLessThanOrEqual(themes);
        expect(size.rounds).toBeGreaterThanOrEqual(1);
        expect(size.themesPerRound).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe('пресеты', () => {
  it('укладываются в лимиты игры', () => {
    for (const preset of RULES_PRESETS) {
      expect(preset.size.rounds).toBeLessThanOrEqual(GAME_LIMITS.rounds[1]);
      expect(preset.size.themesPerRound).toBeLessThanOrEqual(GAME_LIMITS.themesPerRound[1]);
      expect(preset.size.finalThemes).toBeLessThanOrEqual(GAME_LIMITS.finalThemes[1]);
      expect(preset.modifiers.perRound).toBeLessThanOrEqual(GAME_LIMITS.modifiersPerRound[1]);
      for (const kind of preset.modifiers.kinds) expect(MODIFIER_KINDS).toContain(kind);
      expect(Object.keys(preset.settings).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    }
  });

  it('только «Со ставками» кладёт сюрпризы на поле', () => {
    expect(RULES_PRESETS.filter((preset) => preset.modifiers.perRound > 0).map((preset) => preset.id)).toEqual(['stakes']);
  });

  it('неизвестный id даёт классику', () => {
    expect(presetById('nope' as never).id).toBe('classic');
  });
});

describe('countThemes', () => {
  it('считает раундовые и финальные темы всех паков', () => {
    const pack = (themes: number[], final: number) =>
      ({
        rounds: themes.map((count) => ({ themes: Array.from({ length: count }) })),
        final: { themes: Array.from({ length: final }) },
      }) as never;
    expect(countThemes([pack([3, 4], 2), pack([5], 1)])).toEqual({ themes: 12, finalThemes: 3 });
  });
});
