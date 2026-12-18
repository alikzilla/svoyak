import type { AccountsObject } from './AccountsObject.js';
import type { LibraryObject } from './LibraryObject.js';
import type { MediaObject } from './MediaObject.js';
import type { RoomObject } from './RoomObject.js';

export interface Env {
  ROOM: DurableObjectNamespace<RoomObject>;
  LIBRARY: DurableObjectNamespace<LibraryObject>;
  MEDIA: DurableObjectNamespace<MediaObject>;
  ACCOUNTS: DurableObjectNamespace<AccountsObject>;
  ASSETS: Fetcher;
  /** Старый пароль ведущего: им хозяин забирает библиотеку, жившую до аккаунтов. */
  HOST_PASSWORD?: string;
  /** Вход через Google (необязательно): OAuth-клиент из Google Cloud Console. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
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
