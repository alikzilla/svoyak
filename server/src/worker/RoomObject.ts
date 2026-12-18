import { DurableObject } from 'cloudflare:workers';
import type { GameRecipe, GameResult, ModifierKind, ModifierPlan, Pack, RoomSettings, RoomState } from '@svoyak/shared';
import { CLOSE_ROOM_GONE, DEFAULT_SETTINGS, EMPTY_MODIFIER_PLAN } from '@svoyak/shared';
import type { GameAction } from '../engine/actions.js';
import { RoomHub, type ConnectionData, type HubConnection } from '../room/RoomHub.js';
import type { RuntimeSnapshot } from '../room/RoomRuntime.js';
import { planUndoWrites } from '../room/undo.js';
import { libraryOf, mediaOf, type Env } from './env.js';

/** Комната живёт сутки с момента создания, потом стирается сама. */
export const ROOM_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const EMPTY: ConnectionData = { role: null, playerId: null };

export interface CreateRoomRequest {
  code: string;
  hostToken: string;
  pack: Pack;
  settings?: Partial<RoomSettings>;
  modifierCells: Record<string, ModifierKind>;
  modifierPlan: ModifierPlan;
  origin: string;
  /** Временные пространства медиа локальных паков: стираются вместе с комнатой. */
  tempSpaces?: string[];
  /** Библиотека ведущего: итог вечера и место в облаке — её. */
  libraryKey: string;
}

interface UndoRow {
  ref: RoomState;
  seq: number;
}

/** Состояние, поднятое с диска, чинится так же, как раньше чинились файлы
 *  комнат: никто не подключён, а поля из новых версий получают значения. */
function revive(state: RoomState): RoomState {
  return {
    ...state,
    hostConnected: false,
    settings: { ...DEFAULT_SETTINGS, ...state.settings },
    players: state.players.map((player) => ({ ...player, connected: false, hints: player.hints ?? 0 })),
    modifierCells: state.modifierCells ?? {},
    modifierPlan: state.modifierPlan ?? EMPTY_MODIFIER_PLAN,
    modifier: state.modifier ?? null,
  };
}

/**
 * Одна комната. Держит WebSocket всех участников через Hibernation API:
 * между сообщениями объект может уснуть и не тратить бесплатные лимиты, а
 * соединения остаются открытыми. Поэтому всё нужное лежит в SQLite объекта —
 * состояние, пак, стек отмен и ждущий таймер, — а таймеры игры идут на
 * будильнике объекта, который его будит.
 */
export class RoomObject extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly hub: RoomHub;
  private readonly wrappers = new WeakMap<WebSocket, HubConnection>();
  private origin = '';
  private createdAt = 0;
  private savedPack: Pack | null = null;
  private savedUndo: UndoRow[] = [];
  private undoSeq = 0;
  /** Последний записанный ждущий таймер: не переписываем строку без нужды. */
  private savedPending: string | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS undo (seq INTEGER PRIMARY KEY, json TEXT NOT NULL)');
    // Пульс клиента отвечается без пробуждения объекта.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));

    this.hub = new RoomHub({
      connections: () => this.openSockets().map((ws) => this.wrap(ws)),
      resolveRecipe: (recipe: GameRecipe) => this.library().resolveRecipe(recipe) as Promise<Pack | string>,
      saveResult: (result: GameResult) => this.library().saveResult(result),
      save: (snapshot) => this.save(snapshot),
      erase: () => this.erase(),
      scheduler: {
        set: (at) => void this.ctx.storage.setAlarm(at),
        clear: () => this.scheduleExpiry(),
      },
      joinUrl: (code) => `${this.origin}/join?code=${code}`,
    });

    this.load();
  }

  /** Создать комнату с этим кодом. false — код занят живой комнатой. */
  async create(request: CreateRoomRequest): Promise<boolean> {
    if (this.hub.state && !this.expired()) return false;
    this.erase();
    this.origin = request.origin;
    this.setMeta('origin', request.origin);
    this.setMeta('library', request.libraryKey);
    if (request.tempSpaces && request.tempSpaces.length > 0) {
      this.setMeta('tempSpaces', JSON.stringify(request.tempSpaces));
    }
    this.hub.create({
      code: request.code,
      hostToken: request.hostToken,
      pack: request.pack,
      ...(request.settings ? { settings: request.settings } : {}),
      modifierCells: request.modifierCells,
      modifierPlan: request.modifierPlan,
    });
    this.createdAt = this.hub.state?.createdAt ?? Date.now();
    this.scheduleExpiry();
    return true;
  }

  /** Коротко о комнате для списка «рядом»: null — её уже нет. */
  async summary(): Promise<{ phase: RoomState['phase']; players: number; createdAt: number } | null> {
    const state = this.hub.state;
    if (!state || this.expired()) return null;
    return { phase: state.phase, players: state.players.length, createdAt: state.createdAt };
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Нужен WebSocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(EMPTY);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > 64 * 1024) return;
    if (this.hub.state && this.expired()) this.expire();
    await this.hub.handle(this.wrap(ws), message);
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    this.hub.disconnected(this.wrap(ws));
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // уже закрыт
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.hub.disconnected(this.wrap(ws));
  }

  override async alarm(): Promise<void> {
    if (!this.hub.state) return;
    const due = this.hub.alarmAt;
    if (due !== null && due <= Date.now() + 5) {
      this.hub.fireTimer();
    }
    if (this.expired()) {
      this.expire();
      return;
    }
    const next = this.hub.alarmAt;
    if (next !== null) await this.ctx.storage.setAlarm(next);
    else this.scheduleExpiry();
  }

  private openSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  private wrap(ws: WebSocket): HubConnection {
    let conn = this.wrappers.get(ws);
    if (!conn) {
      conn = {
        send: (message) => ws.send(message),
        close: (code, reason) => ws.close(code, reason),
        getData: () => (ws.deserializeAttachment() as ConnectionData | null) ?? EMPTY,
        setData: (data) => ws.serializeAttachment(data),
      };
      this.wrappers.set(ws, conn);
    }
    return conn;
  }

  private getMeta(key: string): string | null {
    const row = this.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0];
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }

  /** Поднять комнату после засыпания объекта. */
  private load(): void {
    const stateJson = this.getMeta('state');
    const packJson = this.getMeta('pack');
    if (!stateJson || !packJson) return;
    this.origin = this.getMeta('origin') ?? '';
    const pack = JSON.parse(packJson) as Pack;
    const state = { ...(JSON.parse(stateJson) as Omit<RoomState, 'pack'>), pack } as RoomState;
    this.createdAt = state.createdAt;
    const pendingJson = this.getMeta('pending');
    this.savedPending = pendingJson;
    const rows = this.sql.exec<{ seq: number; json: string }>('SELECT seq, json FROM undo ORDER BY seq').toArray();
    const undo = rows.map((row) => ({ ...(JSON.parse(row.json) as Omit<RoomState, 'pack'>), pack }) as RoomState);

    // Объект просыпается и тогда, когда кто-то ещё подключён: присутствие
    // берём по живым соединениям, а не «все отключены», как после перезапуска.
    const revived = revive(state);
    const present = this.openSockets().map((ws) => this.wrap(ws).getData());
    const live: RoomState = {
      ...revived,
      hostConnected: present.some((data) => data.role === 'host'),
      players: revived.players.map((player) => ({
        ...player,
        connected: present.some((data) => data.role === 'player' && data.playerId === player.id),
      })),
    };
    this.hub.restore({
      state: live,
      undo,
      pendingExpire: pendingJson ? (JSON.parse(pendingJson) as GameAction | null) : null,
    });
    this.savedPack = pack;
    this.undoSeq = rows.at(-1)?.seq ?? 0;
    // Восстановленный стек отдаёт новые объекты — сверяем по ним.
    const restored = this.hub.snapshotUndo();
    this.savedUndo = restored.map((ref, index) => ({ ref, seq: rows[index]?.seq ?? 0 }));
  }

  /** Сохранить комнату. Пак пишем, только когда он сменился; стек отмен —
   *  только изменившийся хвост: бесплатных записей в сутки сто тысяч. */
  private save(snapshot: RuntimeSnapshot): void {
    const { pack, ...rest } = snapshot.state;
    if (pack !== this.savedPack) {
      this.setMeta('pack', JSON.stringify(pack));
      this.savedPack = pack;
    }
    this.setMeta('state', JSON.stringify(rest));
    const pending = JSON.stringify(snapshot.pendingExpire);
    if (pending !== this.savedPending) {
      this.setMeta('pending', pending);
      this.savedPending = pending;
    }

    const plan = planUndoWrites(this.savedUndo, snapshot.undo);
    for (const seq of plan.remove) this.sql.exec('DELETE FROM undo WHERE seq = ?', seq);
    const kept = plan.kept;
    for (const ref of plan.add) {
      const { pack: _pack, ...undoRest } = ref;
      this.undoSeq += 1;
      this.sql.exec('INSERT INTO undo (seq, json) VALUES (?, ?)', this.undoSeq, JSON.stringify(undoRest));
      kept.push({ ref, seq: this.undoSeq });
    }
    this.savedUndo = kept;
  }

  private erase(): void {
    this.dropTempSpaces();
    this.sql.exec('DELETE FROM meta');
    this.sql.exec('DELETE FROM undo');
    this.savedPack = null;
    this.savedPending = null;
    this.savedUndo = [];
    this.undoSeq = 0;
    void this.ctx.storage.deleteAlarm();
  }

  /** Стереть временные медиа локальных паков и вернуть их место. Стирание
   *  идёт в фоне: `erase` синхронный, а упавшую уборку подберёт будильник
   *  самого пространства. */
  private dropTempSpaces(): void {
    const raw = this.getMeta('tempSpaces');
    if (!raw) return;
    let spaces: unknown;
    try {
      spaces = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(spaces)) return;
    // Заглушку берём сейчас: `erase` сразу после этого стирает meta с ключом библиотеки.
    const library = this.library();
    for (const id of spaces) {
      if (typeof id !== 'string') continue;
      this.ctx.waitUntil(
        (async () => {
          await mediaOf(this.env, id).deleteAll();
          await library.releaseSpace(id);
        })().catch((cause: unknown) => console.error(`[room] уборка ${id}:`, cause)),
      );
    }
  }

  /** Библиотека ведущего, создавшего комнату. Старые комнаты — из общей. */
  private library() {
    return libraryOf(this.env, this.getMeta('library') ?? 'library');
  }

  private expired(): boolean {
    return this.createdAt > 0 && Date.now() - this.createdAt > ROOM_MAX_AGE_MS;
  }

  private expire(): void {
    for (const ws of this.openSockets()) {
      try {
        ws.send(JSON.stringify({ e: 'room:closed', d: { reason: 'Комната закрылась: прошли сутки' } }));
        ws.close(CLOSE_ROOM_GONE, 'room expired');
      } catch {
        // уже закрыт
      }
    }
    this.erase();
    this.hub.forget();
    this.createdAt = 0;
  }

  /** Без таймера игры будильник стоит на конец жизни комнаты. */
  private scheduleExpiry(): void {
    if (this.createdAt > 0) void this.ctx.storage.setAlarm(this.createdAt + ROOM_MAX_AGE_MS);
  }
}
