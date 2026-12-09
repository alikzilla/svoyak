import type { Pack, PackSummary } from './pack.js';
import { hasErrors, validatePack } from './validate.js';

export function summarizePack(pack: Pack): PackSummary {
  const questionsCount = pack.rounds.reduce(
    (sum, round) => sum + round.themes.reduce((inner, theme) => inner + theme.questions.length, 0),
    0,
  );
  return {
    id: pack.id,
    title: pack.title,
    createdAt: pack.createdAt,
    updatedAt: pack.updatedAt,
    ...(pack.author !== undefined ? { author: pack.author } : {}),
    ...(pack.description !== undefined ? { description: pack.description } : {}),
    roundsCount: pack.rounds.length,
    questionsCount,
    finalThemesCount: pack.final.themes.length,
    playable: !hasErrors(validatePack(pack)),
  };
}

/** Все ссылки `src` внутри значения. */
export function collectMediaRefs(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectMediaRefs(item, into);
    return into;
  }
  if (typeof value !== 'object' || value === null) return into;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'src' && typeof item === 'string') into.add(item);
    else collectMediaRefs(item, into);
  }
  return into;
}
