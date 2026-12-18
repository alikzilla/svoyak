import { DurableObject } from 'cloudflare:workers';
import type { NearbyEntry } from '../nearby/rooms.js';
import type { Env } from './env.js';
import { ROOM_MAX_AGE_MS } from './RoomObject.js';

/** Сколько комнат одной сети помним: больше в одной квартире не бывает. */
const MAX_ROOMS = 20;


/**
 * Комнаты одной сети (одного роутера). Свой объект на каждую сеть по
 * хэшу её адреса, внутри — только коды открытых в ней комнат. Записи сами
 * устаревают вместе с комнатами, а закрытые вычищает тот, кто читает список.
 */
export class NearbyObject extends DurableObject<Env> {
  async announce(entry: NearbyEntry): Promise<void> {
    const rooms = (await this.fresh()).filter((room) => room.code !== entry.code);
    rooms.push(entry);
    await this.ctx.storage.put('rooms', rooms.slice(-MAX_ROOMS));
  }

  async entries(): Promise<NearbyEntry[]> {
    return this.fresh();
  }

  async forget(codes: string[]): Promise<void> {
    if (codes.length === 0) return;
    const rooms = (await this.fresh()).filter((room) => !codes.includes(room.code));
    if (rooms.length === 0) await this.ctx.storage.deleteAll();
    else await this.ctx.storage.put('rooms', rooms);
  }

  private async fresh(): Promise<NearbyEntry[]> {
    const rooms = (await this.ctx.storage.get<NearbyEntry[]>('rooms')) ?? [];
    const cutoff = Date.now() - ROOM_MAX_AGE_MS;
    return rooms.filter((room) => room.createdAt > cutoff);
  }
}
