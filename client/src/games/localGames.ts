import { resolveRecipe, type GameRecipe, type GameSummary, type Pack, type RecipeResolution } from '@svoyak/shared';
import type { PackLoader } from '../net/gameApi.js';

/** Паки игры, которых нет ни в облаке, ни на этом устройстве. */
export const missingHere = (game: GameSummary, localIds: Set<string>): string[] =>
  (game.missingPackIds ?? []).filter((id) => !localIds.has(id));

/** Играбельна ли игра на этом устройстве: сервер не нашёл только те паки, что лежат в папке. */
export const playableHere = (game: GameSummary, localIds: Set<string>): boolean =>
  game.playable || ((game.missingPackIds ?? []).length > 0 && missingHere(game, localIds).length === 0);

/** «Нет пака на этом устройстве: <название или id>». */
export function missingPackMessage(ids: string[], titles: Map<string, string>): string {
  return `Нет пака на этом устройстве: ${ids.map((id) => titles.get(id) ?? id).join(', ')}`;
}

/** Состав сохранённой игры, подписанный названиями тем: паки берутся там, где они есть, потерянные остаются пустыми. */
export async function resolveSavedRecipe(recipe: GameRecipe, loadPack: PackLoader): Promise<RecipeResolution> {
  const ids = [...new Set([...recipe.rounds.flat(), ...recipe.final].map((ref) => ref.packId))];
  const loaded = new Map<string, Pack>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        loaded.set(id, await loadPack(id));
      } catch {
        // пака нет — тема в составе останется пустой
      }
    }),
  );
  return resolveRecipe(recipe, (id) => loaded.get(id) ?? null);
}
