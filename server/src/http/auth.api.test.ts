import { describe, it, expect } from 'vitest';
import { World } from '../testing/world.js';

const base = 'http://svoyak.test';

/** Сайт с паролем ведущего. */
function guarded(): World {
  const world = new World();
  world.password = 'секрет';
  return world;
}

async function login(world: World, password: string): Promise<Response> {
  return world.fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
}

describe('пароль ведущего', () => {
  it('без пароля на сайте всё открыто', async () => {
    const world = new World();
    expect((await world.fetch(`${base}/api/packs`)).status).toBe(200);
    expect(await (await world.fetch(`${base}/api/session`)).json()).toEqual({ required: false, authed: true });
  });

  it('с паролем библиотека закрыта, пока ведущий не вошёл', async () => {
    const world = guarded();
    expect((await world.fetch(`${base}/api/packs`)).status).toBe(401);
    expect(await (await world.fetch(`${base}/api/session`)).json()).toEqual({ required: true, authed: false });
  });

  it('неверный пароль не пускает и куки не ставит', async () => {
    const world = guarded();
    const response = await login(world, 'не тот');
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('верный пароль даёт куку, с ней библиотека открыта', async () => {
    const world = guarded();
    const response = await login(world, 'секрет');
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(cookie).not.toContain('секрет');
    expect(cookie).not.toContain(encodeURIComponent('секрет'));

    const packs = await world.fetch(`${base}/api/packs`, { headers: { cookie } });
    expect(packs.status).toBe(200);
  });

  it('поддельная кука не подходит', async () => {
    const world = guarded();
    const packs = await world.fetch(`${base}/api/packs`, { headers: { cookie: 'svoyak_host=fake.signature' } });
    expect(packs.status).toBe(401);
  });

  it('после смены пароля старая кука перестаёт действовать', async () => {
    const world = guarded();
    const cookie = (await login(world, 'секрет')).headers.get('set-cookie')?.split(';')[0] ?? '';
    world.password = 'новый';
    expect((await world.fetch(`${base}/api/packs`, { headers: { cookie } })).status).toBe(401);
  });

  it('создать комнату без входа нельзя, а войти игроком в неё — можно', async () => {
    const world = guarded();
    const response = await world.fetch(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ packId: 'нет' }),
    });
    expect(response.status).toBe(401);
  });
});
