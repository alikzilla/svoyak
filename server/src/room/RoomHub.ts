import type {
  GameRecipe,
  GameResult,
  ModifierKind,
  ModifierPlan,
  Pack,
  Result,
  Role,
  RoomSettings,
  RoomState,
} from '@svoyak/shared';
import { DEFAULT_SETTINGS, REACTIONS, parseWireRequest } from '@svoyak/shared';
import { CLOSE_ROOM_GONE } from '@svoyak/shared';
import type { Effect, GameAction } from '../engine/actions.js';
import { adjustBuzzTime, graceWindowMs } from '../engine/buzz.js';
import { createRoomState } from '../engine/createRoom.js';
import { resultOf } from '../engine/history.js';
import { planModifierCells } from '../engine/modifiers.js';
import { isValidPayload } from '../io/payloads.js';
import { RoomRuntime, type RuntimeSnapshot, type TimerScheduler } from './RoomRuntime.js';

const MAX_NAME_LENGTH = 20;
/** Реакции — украшение, а не канал: чаще этого с одного телефона не пропускаем. */
export const REACTION_MIN_INTERVAL_MS = 600;
/** Сколько последних замеров пинга помним на соединение. */
const RTT_SAMPLES = 10;
/** Пинг, пока замеров ещё нет: типичный мобильный интернет. */
const DEFAULT_RTT_MS = 250;
/** Пинг выше этого — уже не сеть, а подвисший телефон: на окно сбора не влияет. */
const MAX_TRUSTED_RTT_MS = 1500;

/** Кто сидит на этом соединении. Хранится вместе с ним: в Cloudflare —
 *  во вложении WebSocket, которое переживает засыпание комнаты. */
export interface ConnectionData {
  role: Role | null;
  playerId: string | null;
}

export interface HubConnection {
  send(message: string): void;
  close(code: number, reason: string): void;
  getData(): ConnectionData;
  setData(data: ConnectionData): void;
}

export interface RoomHubDeps {
  /** Все открытые соединения этой комнаты. */
  connections(): Iterable<HubConnection>;
  /** Пак по рецепту — для пересборки состава в лобби. */
  resolveRecipe(recipe: GameRecipe): Promise<Pack | string>;
  /** Итоги игры в «Зал славы». Повторный вызов с той же игрой обновляет запись. */
  saveResult(result: GameResult): unknown;
  /** Сохранить комнату целиком. Зовётся после каждого изменения. */
  save(snapshot: RuntimeSnapshot): void;
  /** Комнату закрыли — стереть сохранённое. */
  erase(): void;
  scheduler?: TimerScheduler;
  joinUrl(code: string): string;
  now?: () => number;
}

export interface NewRoom {
  code: string;
  hostToken: string;
  pack: Pack;
  settings?: Partial<RoomSettings>;
  modifierCells?: Record<string, ModifierKind>;
  modifierPlan?: ModifierPlan;
}

type Ack = (result: Result<unknown>) => void;

interface RttState {
  pending: Map<string, number>;
  samples: number[];
}

const ok = (data: unknown = null): Result<unknown> => ({ ok: true, data });
const fail = (error: string): Result<unknown> => ({ ok: false, error });
const fromDispatch = (result: { ok: boolean; error?: string }): Result<unknown> =>
  result.ok ? ok() : fail(result.error ?? 'Ошибка');

/**
 * Одна комната: игра, её участники и их соединения. Не знает, по чему идут
 * сообщения: в Cloudflare это WebSocket внутри Durable Object, в тестах —
 * подставные соединения. Каждой роли уходит своя проекция состояния, так что
 * ответы и чужие ставки до телефонов игроков не доходят.
 */
export class RoomHub {
  private runtime: RoomRuntime | null = null;
  private readonly now: () => number;
  private readonly rtt = new WeakMap<HubConnection, RttState>();
  private readonly lastReactionAt = new Map<string, number>();
  private probeSeq = 0;
  private lastResult = '';

  constructor(private readonly deps: RoomHubDeps) {
    this.now = deps.now ?? Date.now;
  }

  get state(): RoomState | null {
    return this.runtime?.state ?? null;
  }

  get alarmAt(): number | null {
    return this.runtime?.alarmAt ?? null;
  }

  /** Новая комната: состояние с нуля. */
  create(room: NewRoom): void {
    const state = createRoomState({
      code: room.code,
      pack: room.pack,
      settings: { ...DEFAULT_SETTINGS, ...room.settings },
      hostToken: room.hostToken,
      modifierCells: room.modifierCells ?? {},
      modifierPlan: room.modifierPlan ?? { perRound: 0, kinds: [] },
      now: this.now(),
    });
    this.attach(state);
    this.deps.save(this.runtime!.snapshot());
  }

  /** Комната после засыпания или перезапуска. */
  restore(snapshot: RuntimeSnapshot): void {
    this.attach(snapshot.state, snapshot);
  }

  /** Снимки отмены как они лежат в памяти — чтобы сохранять только изменения. */
  snapshotUndo(): RoomState[] {
    return this.runtime?.snapshot().undo ?? [];
  }

  /** Забыть комнату (её стёрли снаружи, например по сроку жизни). */
  forget(): void {
    this.runtime?.dispose();
    this.runtime = null;
  }

  /** Будильник таймера игры. */
  fireTimer(): void {
    this.runtime?.fireTimer();
  }

  /** Входящее сообщение по соединению. */
  async handle(conn: HubConnection, raw: string): Promise<void> {
    const request = parseWireRequest(raw);
    if (!request) return;
    const reply: Ack = (result) => {
      if (request.i !== undefined) this.sendTo(conn, { a: request.i, r: result });
    };

    if (!isValidPayload(request.e, request.d)) {
      reply(fail('Сервер не понял запрос'));
      return;
    }

    try {
      await this.route(conn, request.e, request.d, reply);
    } catch (cause) {
      console.error(`[room] ${request.e}:`, cause);
      reply(fail('Сервер не смог выполнить запрос'));
    }
  }

  /** Соединение закрылось. */
  disconnected(conn: HubConnection): void {
    const room = this.runtime;
    const { role, playerId } = conn.getData();
    if (!room || !role) return;
    // Тот же участник мог уже вернуться с другого соединения: тогда он не ушёл.
    const stillHere = [...this.deps.connections()].some((other) => {
      if (other === conn) return false;
      const data = other.getData();
      return data.role === role && (role !== 'player' || data.playerId === playerId);
    });
    if (stillHere) return;
    if (role === 'host') room.dispatch({ type: 'HOST_PRESENCE', connected: false });
    else if (role === 'player' && playerId) room.dispatch({ type: 'PLAYER_DISCONNECT', playerId });
    this.broadcast();
  }

  private attach(state: RoomState, restore?: RuntimeSnapshot): void {
    const runtime = new RoomRuntime(
      state,
      {
        // Сохраняем после каждого изменения (ниже), а не только по эффекту.
        persist: () => {},
        joinUrlFor: (code) => this.deps.joinUrl(code),
        emit: (effect) => this.emitEffect(effect),
        ...(this.deps.scheduler ? { scheduler: this.deps.scheduler } : {}),
        now: this.now,
      },
      restore ? { undo: restore.undo, pendingExpire: restore.pendingExpire } : undefined,
    );
    runtime.onChange(() => {
      this.deps.save(runtime.snapshot());
      this.recordResult(runtime.state);
      this.broadcast();
    });
    this.runtime = runtime;
  }

  /** Дошедшая до итогов игра попадает в «Зал славы». */
  private recordResult(state: RoomState): void {
    const result = resultOf(state, this.now());
    if (!result) return;
    const key = JSON.stringify(result.players);
    if (key === this.lastResult) return;
    this.lastResult = key;
    void Promise.resolve(this.deps.saveResult(result)).catch((cause: unknown) => {
      console.error('[room] итоги не сохранились:', cause);
    });
  }

  private sendTo(conn: HubConnection, message: unknown): void {
    try {
      conn.send(JSON.stringify(message));
    } catch {
      // соединение уже закрыто — узнаем об этом из disconnected
    }
  }

  private push(conn: HubConnection, event: string, data: unknown): void {
    this.sendTo(conn, { e: event, d: data });
  }

  private members(): HubConnection[] {
    return [...this.deps.connections()].filter((conn) => conn.getData().role !== null);
  }

  /** Каждому соединению — своя проекция: игрок не должен получить данные ведущего. */
  private broadcast(): void {
    const room = this.runtime;
    if (!room) return;
    let hostView: unknown = null;
    let boardView: unknown = null;
    for (const conn of this.members()) {
      const { role, playerId } = conn.getData();
      if (role === 'host') this.push(conn, 'state:sync', (hostView ??= room.hostView()));
      else if (role === 'board') this.push(conn, 'state:sync', (boardView ??= room.boardView()));
      else if (playerId) this.push(conn, 'state:sync', room.playerView(playerId));
    }
  }

  private emitEffect(effect: Effect): void {
    if (effect.type === 'sound') {
      for (const conn of this.members()) this.push(conn, 'sound:play', effect.sound);
      return;
    }
    if (effect.type !== 'toast') return;
    const payload = { text: effect.text, tone: effect.tone };
    for (const conn of this.members()) {
      const { role, playerId } = conn.getData();
      const to = effect.to;
      if (to === 'all' || (to === 'host' && role === 'host') || (typeof to === 'object' && to.playerId === playerId)) {
        this.push(conn, 'toast', payload);
      }
    }
  }

  /** Пинг до соединения по часам сервера: минимальный из последних замеров. */
  private rttOf(conn: HubConnection): number {
    const samples = this.rtt.get(conn)?.samples ?? [];
    return samples.length === 0 ? DEFAULT_RTT_MS : Math.min(...samples);
  }

  private playerRtts(): number[] {
    const rtts: number[] = [];
    for (const conn of this.members()) {
      if (conn.getData().role !== 'player') continue;
      const rtt = this.rttOf(conn);
      if (rtt <= MAX_TRUSTED_RTT_MS) rtts.push(rtt);
    }
    return rtts;
  }

  private rttState(conn: HubConnection): RttState {
    let state = this.rtt.get(conn);
    if (!state) {
      state = { pending: new Map(), samples: [] };
      this.rtt.set(conn, state);
    }
    return state;
  }

  private async route(conn: HubConnection, event: string, data: unknown, reply: Ack): Promise<void> {
    const payload = (data ?? {}) as Record<string, unknown>;

    if (event === 'clock:ping') {
      const probe = `${++this.probeSeq}`;
      const rtt = this.rttState(conn);
      rtt.pending.set(probe, this.now());
      // Незакрытые замеры не копим: телефон, который не отвечает, не раздувает память.
      if (rtt.pending.size > 4) rtt.pending.delete(rtt.pending.keys().next().value as string);
      reply({ t0: payload['t0'], tServer: this.now(), probe } as unknown as Result<unknown>);
      return;
    }

    if (event === 'clock:probe') {
      const rtt = this.rttState(conn);
      const sentAt = rtt.pending.get(String(payload['probe']));
      if (sentAt === undefined) return;
      rtt.pending.delete(String(payload['probe']));
      rtt.samples = [...rtt.samples, this.now() - sentAt].slice(-RTT_SAMPLES);
      return;
    }

    if (event === 'room:create') {
      reply(fail('Комната создаётся по ссылке ведущего'));
      return;
    }

    const room = this.runtime;
    if (!room) {
      reply(fail(event === 'room:rejoin' ? 'Комната больше не существует' : 'Комната с таким кодом не найдена'));
      return;
    }

    if (event === 'room:leave') {
      conn.setData({ role: null, playerId: null });
      reply(ok());
      return;
    }

    if (event === 'room:watch') {
      conn.setData({ role: 'board', playerId: null });
      reply(ok());
      this.broadcast();
      return;
    }

    if (event === 'room:join') {
      const code = String(payload['code']);
      if (code !== room.state.code) {
        reply(fail('Комната с таким кодом не найдена'));
        return;
      }
      const name = String(payload['name']).trim().slice(0, MAX_NAME_LENGTH);
      const playerId = crypto.randomUUID();
      const sessionToken = crypto.randomUUID();
      const result = room.dispatch({ type: 'PLAYER_JOIN', playerId, name, sessionToken, at: this.now() });
      if (!result.ok) {
        reply(fail(result.error ?? 'Не удалось войти'));
        return;
      }
      const me = room.state.players.find((player) => player.sessionToken === sessionToken);
      conn.setData({ role: 'player', playerId: me?.id ?? playerId });
      reply(ok({ playerId: me?.id ?? playerId, sessionToken }));
      this.broadcast();
      return;
    }

    if (event === 'room:rejoin') {
      const role = payload['role'] as Role;
      const token = String(payload['token']);
      if (role === 'host') {
        if (token !== room.state.hostToken) {
          reply(fail('Неверный токен ведущего'));
          return;
        }
        conn.setData({ role: 'host', playerId: null });
        room.dispatch({ type: 'HOST_PRESENCE', connected: true });
        reply(ok({ playerId: null, role: 'host' }));
        this.broadcast();
        return;
      }
      if (role === 'board') {
        conn.setData({ role: 'board', playerId: null });
        reply(ok({ playerId: null, role: 'board' }));
        this.broadcast();
        return;
      }
      const player = room.state.players.find((candidate) => candidate.sessionToken === token);
      if (!player) {
        reply(fail('Игрок не найден: войдите заново по коду'));
        return;
      }
      const result = room.dispatch({
        type: 'PLAYER_JOIN',
        playerId: player.id,
        name: player.name,
        sessionToken: token,
        at: this.now(),
      });
      if (!result.ok) {
        reply(fail(result.error ?? 'Не удалось вернуться в игру'));
        return;
      }
      conn.setData({ role: 'player', playerId: player.id });
      reply(ok({ playerId: player.id, role: 'player' }));
      this.broadcast();
      return;
    }

    const { role, playerId } = conn.getData();

    if (event.startsWith('host:')) {
      if (role !== 'host') {
        reply(fail('Это действие доступно только ведущему'));
        return;
      }
      await this.hostEvent(event, payload, reply, room);
      return;
    }

    if (event.startsWith('player:')) {
      if (role !== 'player' || !playerId) {
        reply(fail('Вы не в игре'));
        return;
      }
      this.playerEvent(conn, event, payload, playerId, reply, room);
      return;
    }

    reply(fail('Сервер не понял запрос'));
  }

  private async hostEvent(
    event: string,
    payload: Record<string, unknown>,
    reply: Ack,
    room: RoomRuntime,
  ): Promise<void> {
    const at = this.now();
    const simple: Record<string, () => GameAction> = {
      'host:startGame': () => ({ type: 'START_GAME', at }),
      'host:openBuzzer': () => ({ type: 'OPEN_BUZZER', at }),
      'host:revealAnswer': () => ({ type: 'REVEAL_ANSWER', at }),
      'host:skipQuestion': () => ({ type: 'SKIP_QUESTION', at }),
      'host:extendTime': () => ({ type: 'EXTEND_TIME', at }),
      'host:continue': () => ({ type: 'CONTINUE', at }),
      'host:nextRound': () => ({ type: 'NEXT_ROUND', at }),
      'host:pickQuestion': () => ({
        type: 'PICK_QUESTION',
        themeId: String(payload['themeId']),
        questionId: String(payload['questionId']),
        at,
      }),
      'host:judge': () => ({ type: 'JUDGE', verdict: payload['verdict'] as 'correct' | 'wrong', at }),
      'host:setControl': () => ({ type: 'SET_CONTROL', playerId: String(payload['playerId']) }),
      'host:pause': () => ({ type: 'PAUSE', paused: payload['paused'] === true }),
      'host:finalJudge': () => ({ type: 'FINAL_JUDGE', correct: payload['correct'] === true, at }),
      'host:adjustScore': () => ({
        type: 'SET_SCORE',
        playerId: String(payload['playerId']),
        score: Number(payload['score']),
      }),
      'host:giveHint': () => ({ type: 'GIVE_HINT', playerId: String(payload['playerId']), at }),
      'host:updateSettings': () => ({ type: 'SET_SETTINGS', settings: payload as Partial<RoomSettings> }),
    };

    const make = simple[event];
    if (make) {
      reply(fromDispatch(room.dispatch(make())));
      return;
    }

    if (event === 'host:kick') {
      const target = String(payload['playerId']);
      const result = room.dispatch({ type: 'PLAYER_KICK', playerId: target });
      if (result.ok) {
        for (const other of this.members()) {
          if (other.getData().playerId !== target) continue;
          this.push(other, 'room:closed', { reason: 'Ведущий удалил вас из игры' });
          other.setData({ role: null, playerId: null });
        }
      }
      reply(fromDispatch(result));
      return;
    }

    if (event === 'host:undo') {
      reply(room.undo() ? ok() : fail('Отменять нечего'));
      return;
    }

    if (event === 'host:setRecipe') {
      const pack = await this.deps.resolveRecipe(payload['recipe'] as GameRecipe);
      if (typeof pack === 'string') {
        reply(fail(pack));
        return;
      }
      // Раскладку считаем здесь, а не в редьюсере: она случайна, а редьюсер чистый.
      const modifierCells = planModifierCells(pack, room.state.modifierPlan);
      reply(fromDispatch(room.dispatch({ type: 'SET_PACK', pack, modifierCells })));
      return;
    }

    if (event === 'host:closeRoom') {
      // Узнают все, включая самого ведущего: его вкладка уходит к сборке новой игры.
      const everyone = this.members();
      reply(ok());
      for (const other of everyone) {
        this.push(other, 'room:closed', { reason: 'Ведущий закрыл комнату' });
        other.setData({ role: null, playerId: null });
      }
      room.dispose();
      this.runtime = null;
      this.deps.scheduler?.clear();
      this.deps.erase();
      for (const other of this.deps.connections()) other.close(CLOSE_ROOM_GONE, 'room closed');
      return;
    }

    reply(fail('Сервер не понял запрос'));
  }

  private playerEvent(
    conn: HubConnection,
    event: string,
    payload: Record<string, unknown>,
    playerId: string,
    reply: Ack,
    room: RoomRuntime,
  ): void {
    const at = this.now();
    switch (event) {
      case 'player:buzz': {
        const openedAt = room.state.buzz.openedAt ?? at;
        const reactionMs = payload['reactionMs'] as number | null;
        // Пока кнопка закрыта, «реакции» нет: это фальстарт, его считает редьюсер.
        const adjusted =
          room.state.phase === 'buzzer_open'
            ? adjustBuzzTime({ reactionMs, openedAt, receivedAt: at, rttMs: this.rttOf(conn) })
            : at;
        const action: GameAction =
          adjusted === 'early'
            ? { type: 'BUZZ', playerId, atServerTime: at, receivedAt: at, early: true }
            : {
                type: 'BUZZ',
                playerId,
                atServerTime: adjusted,
                receivedAt: at,
                graceMs: graceWindowMs(this.playerRtts(), room.state.settings.buzzGraceMs),
              };
        reply(fromDispatch(room.dispatch(action)));
        return;
      }
      case 'player:catTransfer':
        if (room.state.cat?.fromPlayerId !== playerId) {
          reply(fail('Кота передаёт тот, кто его открыл'));
          return;
        }
        reply(fromDispatch(room.dispatch({ type: 'CAT_TRANSFER', toPlayerId: String(payload['toPlayerId']), at })));
        return;
      case 'player:modifierTarget':
        if (room.state.modifier?.playerId !== playerId) {
          reply(fail('Выбирает тот, кто открыл клетку'));
          return;
        }
        reply(
          fromDispatch(
            room.dispatch({
              type: 'MODIFIER_TARGET',
              playerId,
              targetPlayerId: String(payload['targetPlayerId']),
              at,
            }),
          ),
        );
        return;
      case 'player:bid':
        reply(
          fromDispatch(
            room.dispatch({ type: 'BID', playerId, amount: payload['amount'] as number | 'all-in' | 'pass', at }),
          ),
        );
        return;
      case 'player:finalRemoveTheme':
        reply(
          fromDispatch(room.dispatch({ type: 'FINAL_REMOVE_THEME', playerId, themeId: String(payload['themeId']), at })),
        );
        return;
      case 'player:finalBet':
        reply(fromDispatch(room.dispatch({ type: 'FINAL_BET', playerId, bet: Number(payload['bet']), at })));
        return;
      case 'player:finalAnswer':
        reply(fromDispatch(room.dispatch({ type: 'FINAL_ANSWER', playerId, answer: String(payload['answer']), at })));
        return;
      case 'player:react': {
        const emoji = String(payload['emoji']);
        if (!(REACTIONS as readonly string[]).includes(emoji)) {
          reply(fail('Такой реакции нет'));
          return;
        }
        if (at - (this.lastReactionAt.get(playerId) ?? 0) < REACTION_MIN_INTERVAL_MS) {
          reply(fail('Не так часто'));
          return;
        }
        this.lastReactionAt.set(playerId, at);
        const reaction = { playerId, emoji, id: `${room.state.code}:${playerId}:${at}` };
        for (const other of this.members()) this.push(other, 'reaction', reaction);
        reply(ok());
        return;
      }
      default:
        reply(fail('Сервер не понял запрос'));
    }
  }
}
