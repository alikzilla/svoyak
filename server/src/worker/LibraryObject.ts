import { DurableObject } from 'cloudflare:workers';
import type { ComposeRequest, Game, GameRecipe, GameResult, Pack } from '@svoyak/shared';
import { Library, type SetupRequest } from '../library/Library.js';
import type { Env } from './env.js';
import { SEED_PACKS } from './seed.js';
import { SqlDocStore } from './sqlStore.js';

/**
 * Паки, игры и «Зал славы». Один объект на весь сайт: Cloudflare пропускает
 * запросы к нему по одному, поэтому две правки пака не перебьют друг друга.
 */
export class LibraryObject extends DurableObject<Env> {
  private readonly library: Library;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.library = new Library(new SqlDocStore(ctx.storage.sql));
    this.library.seed(SEED_PACKS);
  }

  listPacks() {
    return this.library.listPacks();
  }

  getPack(id: string) {
    return this.library.getPack(id);
  }

  savePack(pack: Pack) {
    this.library.savePack(pack);
  }

  deletePack(id: string) {
    return this.library.deletePack(id);
  }

  compose(request: ComposeRequest) {
    return this.library.compose(request);
  }

  getGame(id: string) {
    return this.library.getGame(id);
  }

  listGames() {
    return this.library.listGames();
  }

  saveGame(game: Game) {
    this.library.saveGame(game);
  }

  deleteGame(id: string) {
    this.library.deleteGame(id);
  }

  composition(game: Game) {
    return this.library.composition(game);
  }

  resolveSetup(request: SetupRequest) {
    return this.library.resolveSetup(request);
  }

  resolveRecipe(recipe: GameRecipe) {
    return this.library.resolveRecipe(recipe);
  }

  saveResult(result: GameResult) {
    this.library.saveResult(result);
  }

  history() {
    return this.library.history();
  }
}
