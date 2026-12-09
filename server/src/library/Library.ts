import type {
  ComposeRequest,
  ComposeResponse,
  Game,
  GameRecipe,
  GameResult,
  GameSummary,
  HistoryResponse,
  ModifierPlan,
  Pack,
  PackLookup,
  PackSummary,
  RecipeResolution,
  StorageUsage,
  ThemeRef,
} from '@svoyak/shared';
import {
  EMPTY_MODIFIER_PLAN,
  buildPackFromRecipe,
  draftRecipe,
  hasErrors,
  resolveRecipe,
  validatePack,
} from '@svoyak/shared';
import { hallOfFame } from '../engine/history.js';
import { StorageLedger } from './storage.js';
import type { DocStore } from './store.js';

/** Идентификатор приходит от клиента: только безопасные символы. */
export const isSafeId = (id: string): boolean => /^[a-zA-Z0-9_-]{1,120}$/.test(id);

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

/** Резолвится ли ссылка: тема раунда ищется среди тем всех раундов пака,
 *  финальная — среди финальных. */
function resolves(ref: ThemeRef, lookup: PackLookup, final: boolean): boolean {
  const pack = lookup(ref.packId);
  if (!pack) return false;
  if (final) return pack.final.themes.some((theme) => theme.id === ref.themeId);
  return pack.rounds.some((round) => round.themes.some((theme) => theme.id === ref.themeId));
}

export function summarizeGame(game: Game, lookup: PackLookup): GameSummary {
  const roundRefs = game.recipe.rounds.flat();
  let missingRefs = 0;
  for (const ref of roundRefs) if (!resolves(ref, lookup, false)) missingRefs += 1;
  for (const ref of game.recipe.final) if (!resolves(ref, lookup, true)) missingRefs += 1;

  return {
    id: game.id,
    title: game.title,
    createdAt: game.createdAt,
    updatedAt: game.updatedAt,
    roundsCount: game.recipe.rounds.length,
    themesCount: roundRefs.length,
    finalThemesCount: game.recipe.final.length,
    modifiersPerRound: game.modifiers.perRound,
    missingRefs,
    // Играть можно только целой игрой: потерянную тему ведущий должен увидеть
    // до гостей, а не обнаружить пустую клетку на доске.
    playable: missingRefs === 0 && roundRefs.length > 0 && game.recipe.final.length > 0,
  };
}

/** Недоделанный пак можно править, но играть им нельзя. */
export function validatePlayable(pack: Pack): Pack | string {
  const errors = validatePack(pack).filter((issue) => issue.level === 'error');
  if (errors.length > 0) {
    return `Пак не готов к игре: ${errors[0]?.message ?? ''}${errors.length > 1 ? ` (и ещё ${errors.length - 1})` : ''}`;
  }
  return pack;
}

export interface GameSetup {
  pack: Pack;
  /** План, по которому комната раскладывает клетки-модификаторы: пустой,
   *  если комната создана по голому паку или рецепту без игры. */
  modifierPlan: ModifierPlan;
}

export interface SetupRequest {
  packId?: string;
  recipe?: GameRecipe;
  gameId?: string;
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

/**
 * Паки, игры и «Зал славы». Одна библиотека на весь сайт: в Cloudflare её
 * держит один Durable Object, поэтому записи не перебивают друг друга.
 */
export class Library {
  private readonly ledger: StorageLedger;

  constructor(private readonly store: DocStore) {
    this.ledger = new StorageLedger(store);
  }

  readonly getPack: PackLookup = (id) => (isSafeId(id) ? this.store.get<Pack>('packs', id) : null);

  listPacks(): PackSummary[] {
    return this.store
      .list<Pack>('packs')
      .filter((pack) => typeof pack?.id === 'string')
      .map(summarizePack)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  savePack(pack: Pack): void {
    if (!isSafeId(pack.id)) throw new Error('Неверный идентификатор пака');
    this.store.put('packs', pack.id, pack);
  }

  /** Удаляет пак. Возвращает, можно ли стереть и его медиа: нельзя, если на
   *  папку пака ссылается другой пак (импорт JSON делает копию со старыми ссылками). */
  deletePack(id: string): { mediaFree: boolean } {
    if (!isSafeId(id)) return { mediaFree: false };
    this.store.delete('packs', id);
    const prefix = `/uploads/${id}/`;
    const inUse = this.store
      .list<Pack>('packs')
      .some((pack) => [...collectMediaRefs(pack)].some((src) => src.startsWith(prefix)));
    return { mediaFree: !inUse };
  }

  /** Пустая библиотека получает стартовые паки — один раз за жизнь сайта. */
  seed(packs: Pack[]): number {
    if (this.store.get<boolean>('meta', 'seeded') !== null) return 0;
    let added = 0;
    for (const pack of packs) {
      if (this.store.get('packs', pack.id) !== null) continue;
      this.store.put('packs', pack.id, pack);
      added += 1;
    }
    this.store.put('meta', 'seeded', true);
    return added;
  }

  storageUsage(): StorageUsage {
    return this.ledger.usage();
  }

  /** Залитые в пространство байты. Вид пространства сохраняется, если оно уже есть. */
  recordMedia(spaceId: string, bytes: number): void {
    this.ledger.add(spaceId, bytes, this.ledger.kindOf(spaceId) ?? 'pack');
  }

  /** Байты во временное пространство; false — его уже нет. */
  recordTempMedia(spaceId: string, bytes: number): boolean {
    return this.ledger.addTemp(spaceId, bytes);
  }

  releaseSpace(spaceId: string): void {
    this.ledger.release(spaceId);
  }

  spaceKind(spaceId: string): 'pack' | 'temp' | null {
    return this.ledger.kindOf(spaceId);
  }

  reserveSpace(spaceId: string, bytes: number): void {
    this.ledger.reserve(spaceId, bytes);
  }

  fitsStorage(bytes: number): boolean {
    return this.ledger.fits(bytes);
  }

  /** Облачные паки, которых ещё нет в журнале места: их медиа надо досчитать. */
  needsBackfill(): string[] {
    return this.store
      .list<Pack>('packs')
      .filter((pack) => typeof pack?.id === 'string' && !this.ledger.has(pack.id))
      .map((pack) => pack.id);
  }

  compose(request: ComposeRequest): ComposeResponse {
    return draftRecipe(request, this.getPack);
  }

  getGame(id: string): Game | null {
    return isSafeId(id) ? this.store.get<Game>('games', id) : null;
  }

  listGames(): GameSummary[] {
    return this.store
      .list<Game>('games')
      .filter((game) => typeof game?.id === 'string')
      .map((game) => summarizeGame(game, this.getPack))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  saveGame(game: Game): void {
    if (!isSafeId(game.id)) throw new Error('Неверный идентификатор игры');
    this.store.put('games', game.id, game);
  }

  deleteGame(id: string): void {
    if (isSafeId(id)) this.store.delete('games', id);
  }

  composition(game: Game): RecipeResolution {
    return resolveRecipe(game.recipe, this.getPack);
  }

  /** Пак по рецепту, готовый к игре, или текст ошибки для ведущего. */
  resolveRecipe(recipe: GameRecipe, lookup: PackLookup = this.getPack): Pack | string {
    let pack: Pack;
    try {
      pack = buildPackFromRecipe(recipe, lookup);
    } catch (cause) {
      return cause instanceof Error ? cause.message : 'Не удалось собрать игру';
    }
    return validatePlayable(pack);
  }

  /** Пак и план модификаторов для новой комнаты. `extra` — локальные паки
   *  ведущего: ищутся раньше облачных, так что работает и смесь тех и других. */
  resolveSetup(request: SetupRequest, extra: Pack[] = []): GameSetup | string {
    const lookup: PackLookup = (id) => extra.find((pack) => pack.id === id) ?? this.getPack(id);
    if (request.gameId !== undefined) {
      const game = this.getGame(request.gameId);
      if (!game) return 'Игра не найдена';
      if (!summarizeGame(game, lookup).playable) {
        return 'В игре потерялись темы: откройте её и почините состав';
      }
      const pack = this.resolveRecipe(game.recipe, lookup);
      if (typeof pack === 'string') return pack;
      return { pack, modifierPlan: game.modifiers };
    }
    if (request.recipe) {
      const pack = this.resolveRecipe(request.recipe, lookup);
      return typeof pack === 'string' ? pack : { pack, modifierPlan: EMPTY_MODIFIER_PLAN };
    }
    if (request.packId !== undefined) {
      const pack = lookup(request.packId);
      if (!pack) return 'Пак не найден';
      const playable = validatePlayable(pack);
      return typeof playable === 'string' ? playable : { pack: playable, modifierPlan: EMPTY_MODIFIER_PLAN };
    }
    return 'Не выбран ни пак, ни состав игры';
  }

  /**
   * Итог игры. Комната может вернуться к итогам повторно (отмена,
   * переподключение ведущего) — запись та же, счёт свежий, а время окончания
   * остаётся первым: иначе игра «переезжала» бы на дату последнего касания.
   */
  saveResult(result: GameResult): void {
    if (!isSafeId(result.id)) return;
    const existing = this.store.get<GameResult>('results', result.id);
    this.store.put('results', result.id, { ...result, finishedAt: existing?.finishedAt ?? result.finishedAt });
  }

  history(): HistoryResponse {
    const evenings = this.store
      .list<GameResult>('results')
      .filter((result) => typeof result === 'object' && result !== null && Array.isArray(result.players))
      .sort((left, right) => right.finishedAt - left.finishedAt);
    return { evenings, fame: hallOfFame(evenings) };
  }
}
