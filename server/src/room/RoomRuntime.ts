import type { AnyView, BoardView, HostView, PlayerView, RoomState, TimerKind } from '@svoyak/shared';
import type { Effect, GameAction } from '../engine/actions.js';
import { isUndoable } from '../engine/actions.js';
import { reduce } from '../engine/reducer.js';
import { projectForBoard, projectForHost, projectForPlayer } from './projections.js';
import { cloneState, mergePlayers, UndoStack } from './undo.js';

/** Будильник для таймеров игры. В тестах — setTimeout, в Cloudflare —
 *  будильник Durable Object, который переживает засыпание объекта. */
export interface TimerScheduler {
  /** Разбудить в момент `at` (мс, Date.now()). Прежний будильник отменяется. */
  set(at: number): void;
  clear(): void;
}

export interface RoomRuntimeDeps {
  /** Сохранение: вызывается на эффект `persist` из редьюсера. */
  persist: (state: RoomState) => void;
  joinUrlFor: (code: string) => string;
  /** Звуки и всплывающие сообщения уходят в сокет-слой. */
  emit?: (effect: Effect) => void;
  /** Без него таймеры работают на setTimeout. */
  scheduler?: TimerScheduler;
  now?: () => number;
}

/** Всё, что нужно, чтобы поднять комнату после засыпания или перезапуска. */
export interface RuntimeSnapshot {
  state: RoomState;
  undo: RoomState[];
  pendingExpire: GameAction | null;
}

/** Будильник на setTimeout: для тестов и обычного Node. */
export function timeoutScheduler(fire: () => void, now: () => number = Date.now): TimerScheduler {
  let handle: ReturnType<typeof setTimeout> | null = null;
  return {
    set(at) {
      if (handle) clearTimeout(handle);
      handle = setTimeout(() => {
        handle = null;
        fire();
      }, Math.max(0, at - now()));
    },
    clear() {
      if (handle) clearTimeout(handle);
      handle = null;
    },
  };
}

export interface DispatchResult {
  ok: boolean;
  error?: string;
}

/** Оболочка вокруг чистого редьюсера: таймеры, undo, сохранение и рассылка. */
export class RoomRuntime {
  private current: RoomState;
  private readonly undoStack = new UndoStack();
  private readonly listeners = new Set<() => void>();
  private readonly scheduler: TimerScheduler;
  private readonly now: () => number;
  /** Действие, которое нужно отправить в редьюсер по истечении таймера. */
  private pendingExpire: GameAction | null = null;

  constructor(
    initial: RoomState,
    private readonly deps: RoomRuntimeDeps,
    restore?: Omit<RuntimeSnapshot, 'state'>,
  ) {
    this.current = initial;
    this.now = deps.now ?? Date.now;
    this.scheduler = deps.scheduler ?? timeoutScheduler(() => this.fireTimer(), this.now);
    if (restore) {
      this.undoStack.restore(restore.undo.map((snapshot) => ({ ...snapshot, pack: initial.pack })));
      this.pendingExpire = restore.pendingExpire;
    }
  }

  /** Снимок для сохранения. Пак в снимках отмены не повторяем — он один на комнату. */
  snapshot(): RuntimeSnapshot {
    return {
      state: this.current,
      undo: this.undoStack.list(),
      pendingExpire: this.pendingExpire,
    };
  }

  /** Сработал будильник. Если таймер уже сняли или поставили на паузу — ничего. */
  fireTimer(): void {
    const timer = this.current.timer;
    const onExpire = this.pendingExpire;
    if (!timer || timer.remainingMs !== null || !onExpire) return;
    // Будильник может прийти чуть раньше срока — тогда переставляем.
    if (timer.endsAt > this.now() + 5) {
      this.scheduler.set(timer.endsAt);
      return;
    }
    this.pendingExpire = null;
    this.dispatch(onExpire);
  }

  /** Когда должен прозвенеть будильник: null — таймера нет или он на паузе. */
  get alarmAt(): number | null {
    const timer = this.current.timer;
    if (!timer || timer.remainingMs !== null || !this.pendingExpire) return null;
    return timer.endsAt;
  }

  get state(): RoomState {
    return this.current;
  }

  get canUndo(): boolean {
    return this.undoStack.size > 0;
  }

  /** Только для тестов: снимок изменяемой части состояния. */
  snapshotForTest(): RoomState {
    return cloneState(this.current);
  }

  dispatch(action: GameAction): DispatchResult {
    const undoable = isUndoable(action);
    const before = undoable ? cloneState(this.current) : null;

    const result = reduce(this.current, action);
    if (result.error !== undefined) return { ok: false, error: result.error };

    if (before) this.undoStack.push(before);
    this.current = result.state;
    this.applyEffects(result.effects);
    this.notify();
    return { ok: true };
  }

  undo(): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.clearTimer();
    // Состав комнаты и присутствие берём из настоящего: отмена правит игру, а не список игроков.
    this.current = {
      ...previous,
      players: mergePlayers(previous.players, this.current.players),
      hostConnected: this.current.hostConnected,
    };
    this.deps.persist(this.current);
    this.notify();
    return true;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  hostView(): HostView {
    return projectForHost(this.current, this.deps.joinUrlFor(this.current.code), {
      canUndo: this.canUndo,
    });
  }

  playerView(playerId: string): PlayerView {
    return projectForPlayer(this.current, playerId);
  }

  boardView(): BoardView {
    return projectForBoard(this.current, this.deps.joinUrlFor(this.current.code));
  }

  viewFor(role: 'host' | 'board'): AnyView;
  viewFor(role: 'player', playerId: string): AnyView;
  viewFor(role: 'host' | 'player' | 'board', playerId?: string): AnyView {
    if (role === 'host') return this.hostView();
    if (role === 'board') return this.boardView();
    return this.playerView(playerId ?? '');
  }

  dispose(): void {
    this.clearTimer();
    this.listeners.clear();
  }

  private applyEffects(effects: Effect[]): void {
    for (const effect of effects) {
      switch (effect.type) {
        case 'persist':
          this.deps.persist(this.current);
          break;
        case 'setTimer':
          this.startTimer(effect.kind, effect.durationMs, effect.onExpire);
          break;
        case 'clearTimer':
          this.clearTimer();
          break;
        case 'pauseTimer':
          this.pauseTimer();
          break;
        case 'resumeTimer':
          this.resumeTimer();
          break;
        case 'sound':
        case 'toast':
          this.deps.emit?.(effect);
          break;
      }
    }
  }

  private startTimer(kind: TimerKind, durationMs: number, onExpire: GameAction): void {
    this.clearTimer();
    this.pendingExpire = onExpire;
    const endsAt = this.now() + durationMs;
    // Ведущий может судить и на паузе: новый таймер тогда ждёт её конца вместе со всеми.
    const paused = this.current.paused;
    this.current = {
      ...this.current,
      timer: { kind, endsAt, totalMs: durationMs, remainingMs: paused ? durationMs : null },
    };
    if (!paused) this.scheduler.set(endsAt);
  }

  private clearTimer(): void {
    this.scheduler.clear();
    this.pendingExpire = null;
    if (this.current.timer) this.current = { ...this.current, timer: null };
  }

  /** Пауза замораживает остаток: таймер снимается, но состояние помнит, сколько осталось. */
  private pauseTimer(): void {
    const timer = this.current.timer;
    if (!timer || timer.remainingMs !== null) return;
    this.scheduler.clear();
    this.current = {
      ...this.current,
      timer: { ...timer, remainingMs: Math.max(0, timer.endsAt - this.now()) },
    };
  }

  private resumeTimer(): void {
    const timer = this.current.timer;
    const onExpire = this.pendingExpire;
    if (!timer || timer.remainingMs === null || !onExpire) return;
    const endsAt = this.now() + timer.remainingMs;
    // Метка в отложенном действии тоже сдвигается: иначе кнопка после паузы
    // открылась бы «в прошлом» и съела время на ответ.
    if ('at' in onExpire) this.pendingExpire = { ...onExpire, at: onExpire.at + (endsAt - timer.endsAt) };
    this.current = {
      ...this.current,
      timer: { ...timer, endsAt, remainingMs: null },
    };
    this.scheduler.set(endsAt);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
