import type { Player, RoomState } from '@svoyak/shared';

export const UNDO_DEPTH = 50;

/** Копия изменяемой части состояния. Пак неизменяем — переиспользуем по ссылке,
 *  иначе каждый снимок тащил бы весь текст вопросов. */
export function cloneState(state: RoomState): RoomState {
  const { pack, ...mutable } = state;
  return { ...structuredClone(mutable), pack };
}

/**
 * Отмена возвращает игровые последствия действия, но не состав комнаты:
 * тот, кто вошёл после снимка, не должен исчезать, а связь не должна «отваливаться».
 */
export function mergePlayers(snapshot: Player[], current: Player[]): Player[] {
  const now = new Map(current.map((player) => [player.id, player]));

  const restored = snapshot.map((player) => {
    const live = now.get(player.id);
    if (!live) return { ...player, connected: false };
    return { ...player, connected: live.connected, sessionToken: live.sessionToken, name: live.name };
  });

  const joinedLater = current.filter(
    (player) => !snapshot.some((candidate) => candidate.id === player.id),
  );
  return [...restored, ...joinedLater];
}

export class UndoStack {
  private snapshots: RoomState[] = [];

  push(state: RoomState): void {
    this.snapshots.push(cloneState(state));
    if (this.snapshots.length > UNDO_DEPTH) this.snapshots.shift();
  }

  pop(): RoomState | undefined {
    return this.snapshots.pop();
  }

  get size(): number {
    return this.snapshots.length;
  }

  clear(): void {
    this.snapshots = [];
  }

  /** Снимки для сохранения, от старых к новым. */
  list(): RoomState[] {
    return [...this.snapshots];
  }

  restore(snapshots: RoomState[]): void {
    this.snapshots = snapshots.slice(-UNDO_DEPTH);
  }
}

/**
 * Что поменять в сохранённом стеке отмен. Строки сверяются по самим снимкам,
 * а не по позиции: стек меняется только с концов (снизу уходит старый снимок,
 * когда упёрлись в глубину; сверху — новый или снятый отменой). Сверка по
 * позиции после сдвига переписывала бы весь стек — около сотни строк на
 * каждое действие при бесплатных ста тысячах записей в сутки.
 */
export function planUndoWrites<T extends object>(
  saved: ReadonlyArray<{ ref: T; seq: number }>,
  next: readonly T[],
): { remove: number[]; add: T[]; kept: Array<{ ref: T; seq: number }> } {
  const wanted = new Set(next);
  const kept = saved.filter((row) => wanted.has(row.ref));
  const remove = saved.filter((row) => !wanted.has(row.ref)).map((row) => row.seq);
  const have = new Set(kept.map((row) => row.ref));
  return { remove, add: next.filter((ref) => !have.has(ref)), kept };
}
