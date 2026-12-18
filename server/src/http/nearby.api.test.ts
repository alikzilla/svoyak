import { describe, expect, it } from 'vitest';
import type { CreateRoomResult, NearbyRoom } from '@svoyak/shared';
import { demoClassicPack } from '../packs/demo/classic.js';
import { World } from '../testing/world.js';

const HOME = { 'cf-connecting-ip': '85.117.96.10' };
const NEIGHBOUR = { 'cf-connecting-ip': '85.117.96.99' };

const create = async (world: World, body: object, headers = HOME): Promise<CreateRoomResult> => {
  const response = await world.api('POST', '/api/rooms', { packId: demoClassicPack.id, ...body }, headers);
  expect(response.status).toBe(201);
  return (await response.json()) as CreateRoomResult;
};

const nearby = async (world: World, headers: Record<string, string>): Promise<NearbyRoom[]> => {
  world.autoLogin = false;
  const response = await world.api('GET', '/api/nearby', undefined, headers);
  world.autoLogin = true;
  expect(response.status).toBe(200);
  return ((await response.json()) as { rooms: NearbyRoom[] }).rooms;
};

describe('комнаты в одной сети', () => {
  it('гость той же сети видит комнату без аккаунта, сосед — нет', async () => {
    const world = new World([demoClassicPack]);
    const created = await create(world, { mode: 'nearby' });
    expect(created.nearby).toBe(true);

    const rooms = await nearby(world, HOME);
    expect(rooms).toEqual([
      expect.objectContaining({ code: created.code, host: 'Ведущий', title: demoClassicPack.title, players: 0 }),
    ]);
    expect(await nearby(world, NEIGHBOUR)).toEqual([]);
  });

  it('онлайн-комнату в сети не показывает', async () => {
    const world = new World([demoClassicPack]);
    const created = await create(world, {});
    expect(created.nearby).toBeUndefined();
    expect(await nearby(world, HOME)).toEqual([]);
  });

  it('начатую игру убирает из списка', async () => {
    const world = new World([demoClassicPack]);
    const created = await create(world, { mode: 'nearby' });
    world.room(created.code)!.phase = 'picking';
    expect(await nearby(world, HOME)).toEqual([]);
  });

  it('без адреса сети комната играет по коду', async () => {
    const world = new World([demoClassicPack]);
    const created = await create(world, { mode: 'nearby' }, {} as typeof HOME);
    expect(created.nearby).toBe(false);
    expect(created.code).toMatch(/^\d+$/);
  });
});
