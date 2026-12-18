import { STORAGE_BUDGET_BYTES, TEMP_SPACE_TTL_MS, type StorageUsage } from '@svoyak/shared';
import type { DocStore } from './store.js';

export type SpaceKind = 'pack' | 'temp';

interface Space {
  id: string;
  kind: SpaceKind;
  bytes: number;
  reservedBytes: number;
  createdAt: number;
  /** Последний резерв или заливка во временное пространство. */
  touchedAt?: number;
}

/** Временное пространство стирает себя само через TEMP_SPACE_TTL_MS после
 *  первой заливки. Если уборка не дошла до журнала (рабочий процесс умер между
 *  резервом и созданием комнаты, упало освобождение места), запись забываем
 *  с часовым запасом после последней заливки — к этому времени файлов уже нет. */
const TEMP_FORGET_MS = TEMP_SPACE_TTL_MS + 60 * 60 * 1000;

/**
 * Журнал занятого места в облаке. Worker не может спросить Cloudflare, сколько
 * занято, поэтому библиотека считает сама: по записи на пак или временное
 * пространство комнаты.
 */
export class StorageLedger {
  constructor(
    private readonly store: DocStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Запись пространства; забытое временное стирается здесь же. */
  private live(space: Space): Space | null {
    if (space.kind !== 'temp') return space;
    const touchedAt = space.touchedAt ?? space.createdAt;
    if (typeof touchedAt !== 'number') {
      // Запись без отметки (старые данные): считаем новой с этой минуты, а не
      // стираем сразу — вдруг комната ещё играет.
      const stamped = { ...space, touchedAt: this.now() };
      this.store.put('spaces', space.id, stamped);
      return stamped;
    }
    if (touchedAt + TEMP_FORGET_MS >= this.now()) return space;
    this.store.delete('spaces', space.id);
    return null;
  }

  private get(spaceId: string): Space | null {
    const space = this.store.get<Space>('spaces', spaceId);
    return space ? this.live(space) : null;
  }

  /** Записать залитые байты. */
  add(spaceId: string, bytes: number, kind: SpaceKind): void {
    const now = this.now();
    const space = this.get(spaceId) ?? { id: spaceId, kind, bytes: 0, reservedBytes: 0, createdAt: now };
    this.store.put('spaces', spaceId, {
      ...space,
      kind,
      bytes: space.bytes + bytes,
      ...(kind === 'temp' ? { touchedAt: now } : {}),
    });
  }

  /** Байты во временное пространство — только пока оно живо. false — комната
   *  уже стёрла пространство: запись не должна воскресить его как пак. */
  addTemp(spaceId: string, bytes: number): boolean {
    const space = this.get(spaceId);
    if (space?.kind !== 'temp') return false;
    this.store.put('spaces', spaceId, { ...space, bytes: Math.max(0, space.bytes + bytes), touchedAt: this.now() });
    return true;
  }

  /** Занять место под временное пространство заранее. */
  reserve(spaceId: string, bytes: number): void {
    const space = this.get(spaceId);
    const now = this.now();
    this.store.put('spaces', spaceId, {
      id: spaceId,
      kind: 'temp',
      bytes: space?.bytes ?? 0,
      reservedBytes: bytes,
      createdAt: space?.createdAt ?? now,
      touchedAt: now,
    } satisfies Space);
  }

  /** Свой объём для этой библиотеки. Без записи — прежний общий бюджет сайта. */
  setBudget(bytes: number): void {
    this.store.put('meta', 'budget', bytes);
  }

  release(spaceId: string): void {
    this.store.delete('spaces', spaceId);
  }

  usage(): StorageUsage {
    const usedBytes = this.store
      .list<Space>('spaces')
      .map((space) => this.live(space))
      .filter((space): space is Space => space !== null)
      .reduce((sum, space) => sum + Math.max(space.bytes ?? 0, space.reservedBytes ?? 0), 0);
    return { usedBytes, budgetBytes: this.store.get<number>('meta', 'budget') ?? STORAGE_BUDGET_BYTES };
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
