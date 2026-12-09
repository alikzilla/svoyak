import { STORAGE_BUDGET_BYTES, type StorageUsage } from '@svoyak/shared';
import type { DocStore } from './store.js';

export type SpaceKind = 'pack' | 'temp';

interface Space {
  id: string;
  kind: SpaceKind;
  bytes: number;
  reservedBytes: number;
  createdAt: number;
}

/**
 * Журнал занятого места в облаке. Worker не может спросить Cloudflare, сколько
 * занято, поэтому библиотека считает сама: по записи на пак или временное
 * пространство комнаты.
 */
export class StorageLedger {
  constructor(private readonly store: DocStore) {}

  private get(spaceId: string): Space | null {
    return this.store.get<Space>('spaces', spaceId);
  }

  /** Записать залитые байты. */
  add(spaceId: string, bytes: number, kind: SpaceKind): void {
    const space = this.get(spaceId) ?? { id: spaceId, kind, bytes: 0, reservedBytes: 0, createdAt: Date.now() };
    this.store.put('spaces', spaceId, { ...space, kind, bytes: space.bytes + bytes });
  }

  /** Байты во временное пространство — только пока оно живо. false — комната
   *  уже стёрла пространство: запись не должна воскресить его как пак. */
  addTemp(spaceId: string, bytes: number): boolean {
    const space = this.get(spaceId);
    if (space?.kind !== 'temp') return false;
    this.store.put('spaces', spaceId, { ...space, bytes: Math.max(0, space.bytes + bytes) });
    return true;
  }

  /** Занять место под временное пространство заранее. */
  reserve(spaceId: string, bytes: number): void {
    const space = this.get(spaceId);
    this.store.put('spaces', spaceId, {
      id: spaceId,
      kind: 'temp',
      bytes: space?.bytes ?? 0,
      reservedBytes: bytes,
      createdAt: space?.createdAt ?? Date.now(),
    } satisfies Space);
  }

  release(spaceId: string): void {
    this.store.delete('spaces', spaceId);
  }

  usage(): StorageUsage {
    const usedBytes = this.store
      .list<Space>('spaces')
      .reduce((sum, space) => sum + Math.max(space.bytes ?? 0, space.reservedBytes ?? 0), 0);
    return { usedBytes, budgetBytes: STORAGE_BUDGET_BYTES };
  }

  fits(bytes: number): boolean {
    const { usedBytes, budgetBytes } = this.usage();
    return usedBytes + bytes <= budgetBytes;
  }

  has(spaceId: string): boolean {
    return this.get(spaceId) !== null;
  }

  kindOf(spaceId: string): SpaceKind | null {
    return this.get(spaceId)?.kind ?? null;
  }
}
