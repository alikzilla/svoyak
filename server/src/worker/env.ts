import type { LibraryObject } from './LibraryObject.js';
import type { MediaObject } from './MediaObject.js';
import type { RoomObject } from './RoomObject.js';

export interface Env {
  ROOM: DurableObjectNamespace<RoomObject>;
  LIBRARY: DurableObjectNamespace<LibraryObject>;
  MEDIA: DurableObjectNamespace<MediaObject>;
  ASSETS: Fetcher;
  /** Пароль ведущего (секрет в настройках Worker). Пусто — сайт открыт. */
  HOST_PASSWORD?: string;
}

/** Библиотека одна на весь сайт. */
export const libraryOf = (env: Env): DurableObjectStub<LibraryObject> =>
  env.LIBRARY.get(env.LIBRARY.idFromName('library'));

export const roomOf = (env: Env, code: string): DurableObjectStub<RoomObject> =>
  env.ROOM.get(env.ROOM.idFromName(code));

/** Медиа каждого пака — в своём объекте: удалить пак значит стереть объект. */
export const mediaOf = (env: Env, packId: string): DurableObjectStub<MediaObject> =>
  env.MEDIA.get(env.MEDIA.idFromName(packId));
