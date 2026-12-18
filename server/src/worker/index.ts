import { handleApi, type AccountsPort, type ApiContext, type LibraryPort } from '../http/api.js';
import { isSafeId } from '../library/Library.js';
import { pickNearby } from '../nearby/rooms.js';
import { generateRoomCode, isRoomCode } from '../room/roomCode.js';
import { accountsOf, libraryOf, mediaOf, nearbyOf, roomOf, type Env } from './env.js';

export { RoomObject } from './RoomObject.js';
export { LibraryObject } from './LibraryObject.js';
export { MediaObject } from './MediaObject.js';
export { AccountsObject } from './AccountsObject.js';
export { NearbyObject } from './NearbyObject.js';

/** Сколько раз пробуем новый код, если выпал занятый. */
const CODE_ATTEMPTS = 20;

function apiContext(env: Env): ApiContext {
  return {
    accounts: accountsOf(env) as unknown as AccountsPort,
    libraryFor: (key) => libraryOf(env, key) as unknown as LibraryPort,
    legacyPassword: env.HOST_PASSWORD,
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
        : undefined,
    apple:
      env.APPLE_CLIENT_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY
        ? {
            clientId: env.APPLE_CLIENT_ID,
            teamId: env.APPLE_TEAM_ID,
            keyId: env.APPLE_KEY_ID,
            privateKey: env.APPLE_PRIVATE_KEY,
          }
        : undefined,
    media: {
      async put(packId, fileName, type, body, libraryKey) {
        const response = await mediaOf(env, packId).fetch(`https://media/${encodeURIComponent(fileName)}`, {
          method: 'PUT',
          // Объект не знает своего имени, а временному пространству оно нужно для
          // самоуничтожения — как и библиотека, в чьём журнале записано место.
          headers: { 'content-type': type, 'x-space-id': packId, 'x-library': libraryKey },
          body,
        });
        const text = await response.text();
        if (!response.ok) throw new Error(text);
        return { bytes: Number(text) || 0, previousBytes: Number(response.headers.get('x-previous-bytes')) || 0 };
      },
      async totalBytes(spaceId) {
        return mediaOf(env, spaceId).totalBytes();
      },
      async list(spaceId) {
        return mediaOf(env, spaceId).list();
      },
      async deleteAll(packId) {
        await mediaOf(env, packId).deleteAll();
      },
    },
    nearby: {
      async announce(networkKey, room) {
        await nearbyOf(env, networkKey).announce(room);
      },
      async list(networkKey) {
        const stub = nearbyOf(env, networkKey);
        const entries = await stub.entries();
        const summaries = await Promise.all(entries.map((entry) => roomOf(env, entry.code).summary()));
        const { rooms, gone } = pickNearby(entries, summaries);
        if (gone.length > 0) await stub.forget(gone);
        return rooms;
      },
    },
    rooms: {
      async create(room) {
        for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
          const code = generateRoomCode();
          const hostToken = crypto.randomUUID();
          if (await roomOf(env, code).create({ ...room, code, hostToken })) return { code, hostToken };
        }
        throw new Error('Не удалось подобрать свободный код комнаты');
      },
    },
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Соединение участника с комнатой: /ws/<код>.
    if (url.pathname.startsWith('/ws/')) {
      const code = url.pathname.slice('/ws/'.length);
      if (!isRoomCode(code)) return new Response('Комната не найдена', { status: 404 });
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Нужен WebSocket', { status: 426 });
      }
      return roomOf(env, code).fetch(request);
    }

    // Медиа вопросов: /uploads/<пак>/<файл>.
    if (url.pathname.startsWith('/uploads/')) {
      const [packId, fileName, ...rest] = url.pathname.slice('/uploads/'.length).split('/');
      if (!packId || !fileName || rest.length > 0 || !isSafeId(packId)) {
        return new Response('Not found', { status: 404 });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed', { status: 405 });
      }
      const headers = new Headers();
      for (const name of ['range', 'if-none-match']) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      return mediaOf(env, packId).fetch(`https://media/${fileName}`, { method: request.method, headers });
    }

    const api = await handleApi(request, apiContext(env));
    if (api) return api;

    // Всё остальное — собранный клиент. Сюда доходят только запросы, которые
    // Cloudflare не отдал из статики сам (см. run_worker_first).
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
