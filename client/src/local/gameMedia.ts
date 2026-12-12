import { MAX_MEDIA_BYTES, type GameRecipe, type LocalMediaFile, type Media, type Pack, type QuestionContent } from '@svoyak/shared';

/** Имя файла из `media/<имя>` локального пака; чужие ссылки — null. */
export function localMediaName(src: string): string | null {
  const match = /^media\/([^/\\]+)$/.exec(src);
  return match?.[1] ?? null;
}

/** Ключ файла в карте размеров: `${packId}/${file}`. */
export const mediaSizeKey = (packId: string, file: string): string => `${packId}/${file}`;

const mediaOf = (question: QuestionContent): Array<Media | undefined> => [question.media, question.answerMedia];

/**
 * Какие файлы локальных паков нужны этой игре — только темы рецепта, в порядке
 * игры: раунды по порядку, темы сверху вниз, вопросы по цене, затем финал. В
 * этом же порядке они и зальются, чтобы первые вопросы были готовы раньше.
 * Файл больше `MAX_MEDIA_BYTES` в облако не попадёт — он в `oversized`. Файла
 * нет в папке (нет его размера) — в заливку он не идёт вовсе.
 */
export function neededLocalMedia(
  recipe: GameRecipe,
  localPacks: Pack[],
  sizes: Map<string, number>,
): { files: LocalMediaFile[]; oversized: string[] } {
  const byId = new Map(localPacks.map((pack) => [pack.id, pack]));
  const files: LocalMediaFile[] = [];
  const oversized: string[] = [];
  const seen = new Set<string>();

  const take = (packId: string, media: Media | undefined): void => {
    const file = media && localMediaName(media.src);
    if (!file) return;
    const key = mediaSizeKey(packId, file);
    if (seen.has(key)) return;
    seen.add(key);
    const bytes = sizes.get(key);
    if (bytes === undefined) return;
    if (bytes > MAX_MEDIA_BYTES) oversized.push(file);
    else files.push({ packId, file, bytes });
  };

  for (const round of recipe.rounds) {
    for (const ref of round) {
      const pack = byId.get(ref.packId);
      const theme = pack?.rounds.flatMap((item) => item.themes).find((item) => item.id === ref.themeId);
      if (!theme) continue;
      // Цена в игре — по месту вопроса в теме, поэтому порядок темы и есть порядок цен.
      for (const question of theme.questions) for (const media of mediaOf(question)) take(ref.packId, media);
    }
  }
  for (const ref of recipe.final) {
    const theme = byId.get(ref.packId)?.final.themes.find((item) => item.id === ref.themeId);
    if (!theme) continue;
    for (const media of mediaOf(theme.question)) take(ref.packId, media);
  }
  return { files, oversized };
}
