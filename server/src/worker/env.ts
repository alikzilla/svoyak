import type { AccountsObject } from './AccountsObject.js';
import type { LibraryObject } from './LibraryObject.js';
import type { MediaObject } from './MediaObject.js';
import type { NearbyObject } from './NearbyObject.js';
import type { RoomObject } from './RoomObject.js';

export interface Env {
  ROOM: DurableObjectNamespace<RoomObject>;
  LIBRARY: DurableObjectNamespace<LibraryObject>;
  MEDIA: DurableObjectNamespace<MediaObject>;
  ACCOUNTS: DurableObjectNamespace<AccountsObject>;
  NEARBY: DurableObjectNamespace<NearbyObject>;
  ASSETS: Fetcher;
  /** Старый пароль ведущего: им хозяин забирает библиотеку, жившую до аккаунтов. */
  HOST_PASSWORD?: string;
  /** Вход через Google (необязательно): OAuth-клиент из Google Cloud Console. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Вход через Apple (необязательно): Services ID, Team ID, ID ключа и сам ключ `.p8`. */
  APPLE_CLIENT_ID?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string;
}

/** Библиотека ведущего: свой объект на каждый аккаунт. `library` — старая, общая. */
export const libraryOf = (env: Env, key = 'library'): DurableObjectStub<LibraryObject> =>
  env.LIBRARY.get(env.LIBRARY.idFromName(key));

export const accountsOf = (env: Env): DurableObjectStub<AccountsObject> =>
  env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts'));

export const roomOf = (env: Env, code: string): DurableObjectStub<RoomObject> =>
  env.ROOM.get(env.ROOM.idFromName(code));

/** Медиа каждого пака — в своём объекте: удалить пак значит стереть объект. */
export const mediaOf = (env: Env, packId: string): DurableObjectStub<MediaObject> =>
  env.MEDIA.get(env.MEDIA.idFromName(packId));

/** Комнаты одной Wi-Fi сети: объект на сеть, по хэшу её адреса. */
export const nearbyOf = (env: Env, networkKey: string): DurableObjectStub<NearbyObject> =>
  env.NEARBY.get(env.NEARBY.idFromName(networkKey));
