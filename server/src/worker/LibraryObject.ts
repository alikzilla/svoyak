import { DurableObject } from 'cloudflare:workers';
import type { ComposeRequest, Game, GameRecipe, GameResult, Pack } from '@svoyak/shared';
import { Library, type SetupRequest } from '../library/Library.js';
import { sharedRetry } from '../library/sharedRetry.js';
import { mediaOf, type Env } from './env.js';
import { SEED_PACKS } from './seed.js';
import { SqlDocStore } from './sqlStore.js';

/**
 * Паки, игры и «Зал славы». Один объект на весь сайт: Cloudflare пропускает
 * запросы к нему по одному, поэтому две правки пака не перебьют друг друга.
 */
export class LibraryObject extends DurableObject<Env> {
  private readonly library: Library;
  private readonly store: SqlDocStore;
  /** Один прогон на всех: параллельные вызовы не должны записать байты дважды.
   *  Упавший прогон повторится при следующем вызове. */
  private readonly backfill = sharedRetry(() => this.runBackfill());

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SqlDocStore(ctx.storage.sql);
    this.library = new Library(this.store);
    this.library.seed(SEED_PACKS);
  }

  /** Один раз досчитывает медиа, лежавшие в облаке до появления журнала места. */
  private async runBackfill(): Promise<void> {
    const done = this.store.get<boolean>('meta', 'ledgerBackfilled');
    if (done === null) {
      for (const id of this.library.needsBackfill()) {
        const bytes = await mediaOf(this.env, id).totalBytes();
        this.library.recordMedia(id, bytes);
      }
      this.store.put('meta', 'ledgerBackfilled', true);
    }
  }

  async storageUsage() {
    await this.backfill();
    return this.library.storageUsage();
  }

  async recordMedia(spaceId: string, bytes: number) {
    await this.backfill();
    this.library.recordMedia(spaceId, bytes);
  }

  async recordTempMedia(spaceId: string, bytes: number) {
    await this.backfill();
    return this.library.recordTempMedia(spaceId, bytes);
  }

  releaseSpace(spaceId: string) {
    this.library.releaseSpace(spaceId);
  }

  spaceKind(spaceId: string) {
    return this.library.spaceKind(spaceId);
  }

  async reserveSpace(spaceId: string, bytes: number) {
    await this.backfill();
    this.library.reserveSpace(spaceId, bytes);
  }

  async fitsStorage(bytes: number) {
    await this.backfill();
    return this.library.fitsStorage(bytes);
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

  deletePack(id: string, mediaSpace?: string) {
    return this.library.deletePack(id, mediaSpace);
  }

  setBudget(bytes: number) {
    this.library.setBudget(bytes);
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

  resolveSetup(request: SetupRequest, extra?: Pack[]) {
    return this.library.resolveSetup(request, extra);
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
