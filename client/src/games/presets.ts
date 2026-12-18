import type { ModifierPlan, Pack, RoomSettings } from '@svoyak/shared';
import { DEFAULT_SETTINGS, EMPTY_MODIFIER_PLAN } from '@svoyak/shared';

/** Размер игры: сколько раундов, тем в раунде и тем в финале. */
export interface GameSize {
  rounds: number;
  themesPerRound: number;
  finalThemes: number;
}

export type PresetId = 'classic' | 'quick' | 'stakes';

/**
 * Готовые правила для мастера новой игры. Обычному человеку хватает одного
 * нажатия: размер, темп и сюрпризы выставляются разом. Числа остаются под
 * «Дополнительно» и меняются там поверх пресета.
 */
export interface RulesPreset {
  id: PresetId;
  title: string;
  /** Одна строка под названием: что за игра получится. */
  hint: string;
  /** Подробности для карточки: размер, темп, сюрпризы. */
  details: string[];
  size: GameSize;
  settings: RoomSettings;
  modifiers: ModifierPlan;
}

export const RULES_PRESETS: readonly RulesPreset[] = [
  {
    id: 'classic',
    title: 'Классика',
    hint: 'Как по телевизору: два раунда и финал',
    details: ['2 раунда по 5 тем', 'финал из 3 тем', 'ошибка стоит цены вопроса'],
    size: { rounds: 2, themesPerRound: 5, finalThemes: 3 },
    settings: DEFAULT_SETTINGS,
    modifiers: EMPTY_MODIFIER_PLAN,
  },
  {
    id: 'quick',
    title: 'Быстрая',
    hint: 'Один раунд и короткий финал, на полчаса',
    details: ['1 раунд из 5 тем', 'финал из 1 темы', 'короткие паузы и таймеры'],
    size: { rounds: 1, themesPerRound: 5, finalThemes: 1 },
    settings: {
      ...DEFAULT_SETTINGS,
      announceMs: 1500,
      readingMs: 3000,
      buzzOpenMs: 6000,
      answerRevealMs: 5000,
      modifierMs: 4000,
      finalBetTimeMs: 30000,
      finalAnswerTimeMs: 30000,
    },
    modifiers: EMPTY_MODIFIER_PLAN,
  },
  {
    id: 'stakes',
    title: 'Со ставками',
    hint: 'Сюрпризы на поле: джекпот, ограбление, удвоение',
    details: ['2 раунда по 5 тем', '2 сюрприза в каждом раунде', 'счёт может уйти в минус'],
    size: { rounds: 2, themesPerRound: 5, finalThemes: 3 },
    settings: { ...DEFAULT_SETTINGS, penaltyOnWrong: true, allowNegative: true },
    modifiers: { perRound: 2, kinds: ['jackpot', 'robbery', 'double', 'flip', 'swap', 'generosity'] },
  },
];

export const DEFAULT_PRESET: PresetId = 'classic';

export function presetById(id: PresetId): RulesPreset {
  return RULES_PRESETS.find((preset) => preset.id === id) ?? RULES_PRESETS[0]!;
}

/** Сколько тем есть в выбранных паках: раундовых и финальных. */
export function countThemes(packs: Pack[]): { themes: number; finalThemes: number } {
  return packs.reduce(
    (sum, pack) => ({
      themes: sum.themes + pack.rounds.reduce((inner, round) => inner + round.themes.length, 0),
      finalThemes: sum.finalThemes + pack.final.themes.length,
    }),
    { themes: 0, finalThemes: 0 },
  );
}

/** Меньше трёх тем в раунде — уже не раунд, а разминка: лучше убрать раунд. */
const MIN_THEMES_PER_ROUND = 3;

/**
 * Подгоняет размер пресета под то, что есть в паках. Маленький пак не должен
 * ломать «Классику» ошибкой «не хватает тем»: сначала ужимаем темы в раунде
 * (не меньше трёх), потом убираем раунды. null — в паках нет ни одной темы
 * для раунда или финала.
 */
export function fitSize(target: GameSize, available: { themes: number; finalThemes: number }): GameSize | null {
  if (available.themes < 1 || available.finalThemes < 1) return null;
  const finalThemes = Math.min(target.finalThemes, available.finalThemes);
  const floor = Math.min(MIN_THEMES_PER_ROUND, target.themesPerRound);
  for (let rounds = Math.max(1, target.rounds); rounds > 1; rounds -= 1) {
    const themesPerRound = Math.min(target.themesPerRound, Math.floor(available.themes / rounds));
    if (themesPerRound >= floor) return { rounds, themesPerRound, finalThemes };
  }
  return { rounds: 1, themesPerRound: Math.min(target.themesPerRound, available.themes), finalThemes };
}
