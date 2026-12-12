import type { Pack, Result, RoomState } from '@svoyak/shared';
import { CLOSE_ROOM_GONE } from '@svoyak/shared';
import { handleApi, type ApiContext } from '../http/api.js';
import { Library } from '../library/Library.js';
import { MemoryStore } from '../library/store.js';
import { RoomHub, type ConnectionData, type HubConnection } from '../room/RoomHub.js';
import type { RuntimeSnapshot } from '../room/RoomRuntime.js';
import { generateRoomCode } from '../room/roomCode.js';

type Listener = (...args: unknown[]) => void;

interface RoomSlot {
  hub: RoomHub;
  conns: Set<FakeConnection>;
  saved: RuntimeSnapshot | null;
}

/** Соединение глазами комнаты: то, что в Cloudflare было бы WebSocket. */
class FakeConnection implements HubConnection {
  private data: ConnectionData = { role: null, playerId: null };
  open = true;

  constructor(
    private readonly client: FakeClient,
    private readonly slot: RoomSlot,
  ) {}

  send(message: string): void {
    if (this.open) this.client.receive(message);
  }

  close(code: number): void {
    if (!this.open) return;
    this.open = false;
    this.slot.conns.delete(this);
    this.client.closedByServer(code);
  }

  getData(): ConnectionData {
    return this.data;
  }

  setData(data: ConnectionData): void {
    this.data = data;
  }
}

/**
 * Клиент, который ведёт себя как обёртка `client/src/net/socket.ts`: те же
 * `emit`, `on`, `once`, а комната выбирается по коду из запроса. Сообщения
 * идут через тот же JSON, что и по настоящему WebSocket.
 */
export class FakeClient {
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly waiting = new Map<number, (result: unknown) => void>();
  private conn: FakeConnection | null = null;
  private slot: RoomSlot | null = null;
  private nextId = 1;

  constructor(private readonly world: World) {}

  on(event: string, listener: Listener): this {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  off(event: string, listener: Listener): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  once(event: string, listener: Listener): this {
    const wrapped: Listener = (...args) => {
      this.off(event, wrapped);
      listener(...args);
    };
    return this.on(event, wrapped);
  }

  /** Как у Socket.IO: последним аргументом может идти подтверждение. */
  emit(event: string, ...args: unknown[]): void {
    const last = args.at(-1);
    const ack = typeof last === 'function' ? (last as (result: unknown) => void) : null;
    const data = ack ? (args.length > 1 ? args[0] : undefined) : args[0];
    void this.request(event, data, ack);
  }

  /** Запрос с ожиданием ответа. */
  ask<T = unknown>(event: string, payload?: unknown): Promise<Result<T>> {
    return new Promise((resolve) => {
      if (payload === undefined) this.emit(event, resolve);
      else this.emit(event, payload, resolve);
    });
  }

  disconnect(): void {
    this.dropConnection();
  }

  receive(message: string): void {
    const parsed = JSON.parse(message) as { a?: number; r?: unknown; e?: string; d?: unknown };
    if (parsed.a !== undefined) {
      const ack = this.waiting.get(parsed.a);
      this.waiting.delete(parsed.a);
      ack?.(parsed.r);
      return;
    }
    if (parsed.e) for (const listener of this.listeners.get(parsed.e) ?? []) listener(parsed.d);
  }

  closedByServer(code: number): void {
    this.conn = null;
    if (code === CLOSE_ROOM_GONE) this.slot = null;
  }

  private dropConnection(): void {
    const conn = this.conn;
    const slot = this.slot;
    this.conn = null;
    if (!conn || !slot) return;
    conn.open = false;
    slot.conns.delete(conn);
    slot.hub.disconnected(conn);
  }

  private async request(event: string, data: unknown, ack: ((result: unknown) => void) | null): Promise<void> {
    const reply = ack ?? (() => {});
    if (event === 'room:create') {
      const response = await this.world.api('POST', '/api/rooms', data);
      const body = (await response.json()) as { code?: string; hostToken?: string; error?: string };
      if (!response.ok || !body.code || !body.hostToken) {
        reply({ ok: false, error: body.error ?? `Ошибка ${response.status}` });
        return;
      }
      const joined = await this.ask('room:rejoin', { code: body.code, token: body.hostToken, role: 'host' });
      reply(joined.ok ? { ok: true, data: { code: body.code, hostToken: body.hostToken } } : joined);
      return;
    }
    if (event === 'room:leave') {
      this.dropConnection();
      this.slot = null;
      reply({ ok: true, data: null });
      return;
    }
    const code =
      typeof data === 'object' && data !== null && typeof (data as { code?: unknown }).code === 'string'
        ? (data as { code: string }).code
        : null;
    if ((event === 'room:join' || event === 'room:rejoin' || event === 'room:watch') && code) {
      const slot = this.world.slot(code);
      if (slot !== this.slot || !this.conn) {
        this.dropConnection();
        this.slot = slot;
        this.conn = new FakeConnection(this, slot);
        slot.conns.add(this.conn);
      }
    }
    if (!this.conn || !this.slot) {
      reply({ ok: false, error: 'Вы не в комнате' });
      return;
    }
    const message: Record<string, unknown> = { e: event };
    if (data !== undefined) message['d'] = data;
    if (ack) {
      const id = this.nextId++;
      message['i'] = id;
      this.waiting.set(id, ack);
    }
    await this.slot.hub.handle(this.conn, JSON.stringify(message));
  }
}

/**
 * Сайт целиком в памяти: библиотека, API и комнаты по кодам — как в
 * Cloudflare, только без сети. Комнату можно «усыпить и разбудить»
 * (`restart`), чтобы проверить, что она поднимается из сохранённого.
 */
export class World {
  readonly store = new MemoryStore();
  readonly library = new Library(this.store);
  readonly results: unknown[] = [];
  /** Паки, чьи медиа сайт стёр. */
  readonly mediaDeleted: string[] = [];
  /** Загруженные файлы: `пак/имя` → тип. */
  readonly mediaPut = new Map<string, string>();
  /** Размеры загруженных файлов: `пак/имя` → байты. */
  readonly mediaSizes = new Map<string, number>();
  /** Временные пространства, отданные комнате: код → пространства. */
  readonly tempSpaces = new Map<string, string[]>();
  private readonly rooms = new Map<string, RoomSlot>();
  password: string | undefined;

  constructor(packs: Pack[] = []) {
    for (const pack of packs) this.library.savePack(pack);
  }

  connect(): FakeClient {
    return new FakeClient(this);
  }

  /** Состояние комнаты или undefined, если её нет. */
  room(code: string): RoomState | undefined {
    return this.rooms.get(code)?.hub.state ?? undefined;
  }

  /** Комната как её видел бы сервер: `{ state }` или undefined. */
  get(code: string): { state: RoomState } | undefined {
    const state = this.room(code);
    return state ? { state } : undefined;
  }

  saved(code: string): RuntimeSnapshot | null {
    return this.rooms.get(code)?.saved ?? null;
  }

  /** Комната засыпает и просыпается: память теряется, остаётся сохранённое. */
  restart(code: string): RoomState | undefined {
    const old = this.rooms.get(code);
    if (!old) return undefined;
    const slot = this.makeSlot(code);
    slot.conns = old.conns;
    slot.saved = old.saved;
    if (old.saved) slot.hub.restore(structuredClone(old.saved));
    this.rooms.set(code, slot);
    return slot.hub.state ?? undefined;
  }

  slot(code: string): RoomSlot {
    let slot = this.rooms.get(code);
    if (!slot) {
      slot = this.makeSlot(code);
      this.rooms.set(code, slot);
    }
    return slot;
  }

  api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const init: RequestInit = { method, headers: { ...headers } };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      (init.headers as Record<string, string>)['content-type'] = 'application/json';
    }
    return handleApi(new Request(`http://svoyak.test${path}`, init), this.context()).then(
      (response) => response ?? new Response('нет', { status: 404 }),
    );
  }

  /** Как глобальный `fetch`, только запрос уходит прямо в обработчик API. */
  fetch = async (url: string, init?: RequestInit): Promise<Response> =>
    (await handleApi(new Request(url, init), this.context())) ?? new Response('нет', { status: 404 });

  context(): ApiContext {
    return {
      library: this.library,
      password: this.password,
      media: {
        put: async (packId, fileName, type, body) => {
          const size = (await new Response(body).arrayBuffer()).byteLength;
          const key = `${packId}/${fileName}`;
          const previousBytes = this.mediaSizes.get(key) ?? 0;
          this.mediaPut.set(key, type);
          this.mediaSizes.set(key, size);
          return { bytes: size, previousBytes };
        },
        totalBytes: async () => 0,
        list: async (spaceId) =>
          [...this.mediaPut.keys()]
            .filter((key) => key.startsWith(`${spaceId}/`))
            .map((key) => key.slice(spaceId.length + 1)),
        deleteAll: async (packId) => {
          this.mediaDeleted.push(packId);
          for (const key of this.mediaPut.keys()) {
            if (!key.startsWith(`${packId}/`)) continue;
            this.mediaPut.delete(key);
            this.mediaSizes.delete(key);
          }
        },
      },
      rooms: {
        create: async (room) => {
          for (;;) {
            const code = generateRoomCode();
            const slot = this.slot(code);
            if (slot.hub.state) continue;
            const hostToken = crypto.randomUUID();
            const { tempSpaces, ...rest } = room;
            slot.hub.create({ ...rest, code, hostToken });
            if (tempSpaces) this.tempSpaces.set(code, tempSpaces);
            return { code, hostToken };
          }
        },
      },
    };
  }

  private makeSlot(code: string): RoomSlot {
    const slot: RoomSlot = {
      conns: new Set(),
      saved: null,
      hub: null as unknown as RoomHub,
    };
    slot.hub = new RoomHub({
      connections: () => slot.conns,
      resolveRecipe: async (recipe) => this.library.resolveRecipe(recipe),
      saveResult: (result) => {
        this.results.push(result);
        this.library.saveResult(result);
      },
      save: (snapshot) => {
        slot.saved = structuredClone(snapshot);
      },
      erase: () => {
        slot.saved = null;
      },
      joinUrl: (roomCode) => `http://svoyak.test/join?code=${roomCode}`,
    });
    void code;
    return slot;
  }
}
