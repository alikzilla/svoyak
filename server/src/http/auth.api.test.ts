import { describe, it, expect } from 'vitest';
import type { Pack, SessionInfo } from '@svoyak/shared';
import { USER_STORAGE_BYTES } from '@svoyak/shared';
import { World } from '../testing/world.js';
import { makeBlankPack } from '../packs/blank.js';
import { mediaSpaceOf } from './api.js';

const base = 'http://svoyak.test';

/** Сайт глазами гостя: без подставленного входа. */
function guest(): World {
  const world = new World();
  world.autoLogin = false;
  return world;
}

const post = (world: World, path: string, body: unknown, headers: Record<string, string> = {}) =>
  world.fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const cookieOf = (response: Response): string => response.headers.get('set-cookie')?.split(';')[0] ?? '';

async function register(world: World, email = 'ali@example.com', password = 'длинный-пароль', name = 'Алихан') {
  const response = await post(world, '/api/auth/register', { email, password, name });
  return { response, cookie: cookieOf(response) };
}

const session = async (world: World, cookie = ''): Promise<SessionInfo> =>
  (await (await world.fetch(`${base}/api/session`, { headers: cookie ? { cookie } : {} })).json()) as SessionInfo;

describe('аккаунты ведущих', () => {
  it('без входа библиотека и создание комнат закрыты', async () => {
    const world = guest();
    expect((await world.fetch(`${base}/api/packs`)).status).toBe(401);
    expect((await post(world, '/api/rooms', { packId: 'нет' })).status).toBe(401);
    expect(await session(world)).toEqual({ user: null, google: false, apple: false, legacyAvailable: false });
  });

  it('регистрация входит сразу и даёт куку без пароля внутри', async () => {
    const world = guest();
    const { response, cookie } = await register(world);
    expect(response.status).toBe(201);
    expect(cookie).toMatch(/^svoyak_session=[0-9a-f]{64}$/);
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    const info = await session(world, cookie);
    expect(info.user).toMatchObject({ email: 'ali@example.com', name: 'Алихан', methods: ['password'] });
    expect((await world.fetch(`${base}/api/packs`, { headers: { cookie } })).status).toBe(200);
  });

  it('не регистрирует плохие данные и одну почту дважды', async () => {
    const world = guest();
    expect((await register(world, 'не почта')).response.status).toBe(400);
    expect((await register(world, 'a@b.co', 'короткий'.slice(0, 5))).response.status).toBe(400);
    expect((await register(world, 'a@b.co', 'длинный-пароль', '  ')).response.status).toBe(400);
    expect((await register(world, 'Ali@Example.com')).response.status).toBe(201);
    const again = await register(world, ' ali@example.COM ');
    expect(again.response.status).toBe(400);
    expect(await again.response.json()).toEqual({ error: 'Эта почта уже зарегистрирована. Войдите' });
  });

  it('вход по паролю: верный пускает, неверный — нет', async () => {
    const world = guest();
    await register(world);
    const wrong = await post(world, '/api/auth/login', { email: 'ali@example.com', password: 'не тот пароль' });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('set-cookie')).toBeNull();
    const unknown = await post(world, '/api/auth/login', { email: 'nobody@example.com', password: 'длинный-пароль' });
    expect(await unknown.json()).toEqual(await wrong.clone().json().catch(() => ({ error: 'Неверная почта или пароль' })));
    const right = await post(world, '/api/auth/login', { email: 'ALI@example.com', password: 'длинный-пароль' });
    expect(right.status).toBe(200);
    expect((await session(world, cookieOf(right))).user?.email).toBe('ali@example.com');
  });

  it('после десяти неверных паролей почта закрыта на время', async () => {
    const world = guest();
    await register(world);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await post(world, '/api/auth/login', { email: 'ali@example.com', password: `нет-${attempt}-xxxx` });
    }
    const locked = await post(world, '/api/auth/login', { email: 'ali@example.com', password: 'длинный-пароль' });
    expect(locked.status).toBe(401);
    expect(((await locked.json()) as { error: string }).error).toContain('Слишком много попыток');
  });

  it('выход гасит сессию на сервере, а не только куку', async () => {
    const world = guest();
    const { cookie } = await register(world);
    const out = await post(world, '/api/auth/logout', {}, { cookie });
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await world.fetch(`${base}/api/packs`, { headers: { cookie } })).status).toBe(401);
  });

  it('поддельная кука не подходит', async () => {
    const world = guest();
    const packs = await world.fetch(`${base}/api/packs`, { headers: { cookie: `svoyak_session=${'0'.repeat(64)}` } });
    expect(packs.status).toBe(401);
  });

  it('вход с чужого сайта отклоняется', async () => {
    const world = guest();
    await register(world);
    const response = await post(
      world,
      '/api/auth/login',
      { email: 'ali@example.com', password: 'длинный-пароль' },
      { origin: 'https://evil.example' },
    );
    expect(response.status).toBe(403);
  });
});

describe('у каждого ведущего своя библиотека', () => {
  it('пак одного не виден другому, и чужой пак нельзя ни открыть, ни удалить', async () => {
    const world = guest();
    const a = (await register(world, 'a@example.com')).cookie;
    const b = (await register(world, 'b@example.com')).cookie;
    const created = (await (await post(world, '/api/packs', { title: 'Мой пак' }, { cookie: a })).json()) as { pack: Pack };
    const listB = (await (await world.fetch(`${base}/api/packs`, { headers: { cookie: b } })).json()) as {
      packs: { id: string }[];
    };
    expect(listB.packs.map((pack) => pack.id)).not.toContain(created.pack.id);
    expect((await world.fetch(`${base}/api/packs/${created.pack.id}`, { headers: { cookie: b } })).status).toBe(404);
    expect(
      (await world.fetch(`${base}/api/packs/${created.pack.id}`, { method: 'DELETE', headers: { cookie: b } })).status,
    ).toBe(404);
    expect((await world.fetch(`${base}/api/packs/${created.pack.id}`, { headers: { cookie: a } })).status).toBe(200);
  });

  it('медиа пака лежат в папке ведущего: одинаковый id у двоих не делит файлы', async () => {
    const world = guest();
    const a = (await register(world, 'a@example.com')).cookie;
    const b = (await register(world, 'b@example.com')).cookie;
    const pack = (await (await post(world, '/api/packs', { title: 'Общий' }, { cookie: a })).json()) as { pack: Pack };
    // Второй ведущий переносит пак с тем же id со своего ноутбука.
    expect((await post(world, '/api/packs/import', { pack: pack.pack }, { cookie: b })).status).toBe(201);

    const upload = await world.fetch(`${base}/api/packs/${pack.pack.id}/media`, {
      method: 'PUT',
      headers: { cookie: a, 'content-type': 'image/png' },
      body: new Uint8Array([1, 2, 3]),
    });
    const { media } = (await upload.json()) as { media: { src: string } };
    const viewerA = (await session(world, a)).user;
    expect(viewerA).not.toBeNull();
    expect(media.src.startsWith(`/uploads/${mediaSpaceOf(`user-${viewerA?.id}`, pack.pack.id)}/`)).toBe(true);

    // Удаление пака вторым ведущим не трогает файлы первого.
    await world.fetch(`${base}/api/packs/${pack.pack.id}`, { method: 'DELETE', headers: { cookie: b } });
    expect([...world.mediaPut.keys()].some((key) => media.src.endsWith(key))).toBe(true);
  });

  it('новый ведущий получает свой объём облака', async () => {
    const world = guest();
    const { cookie } = await register(world);
    const usage = (await (await world.fetch(`${base}/api/storage`, { headers: { cookie } })).json()) as {
      budgetBytes: number;
    };
    expect(usage.budgetBytes).toBe(USER_STORAGE_BYTES);
  });
});

describe('старая библиотека времён пароля ведущего', () => {
  function legacyWorld(): World {
    const world = guest();
    world.legacyPassword = 'секрет';
    world.library.savePack({ ...makeBlankPack('Старый'), id: 'old-pack' });
    return world;
  }

  it('забирается один раз по старому паролю', async () => {
    const world = legacyWorld();
    const owner = (await register(world, 'owner@example.com')).cookie;
    const other = (await register(world, 'other@example.com')).cookie;
    expect((await session(world, owner)).legacyAvailable).toBe(true);

    expect((await post(world, '/api/auth/claim-legacy', { password: 'не тот' }, { cookie: owner })).status).toBe(401);
    expect((await post(world, '/api/auth/claim-legacy', { password: 'секрет' }, { cookie: owner })).status).toBe(200);
    expect((await post(world, '/api/auth/claim-legacy', { password: 'секрет' }, { cookie: other })).status).toBe(409);
    expect((await session(world, owner)).legacyAvailable).toBe(false);

    const ids = async (cookie: string) =>
      ((await (await world.fetch(`${base}/api/packs`, { headers: { cookie } })).json()) as { packs: { id: string }[] }).packs.map(
        (pack) => pack.id,
      );
    expect(await ids(owner)).toContain('old-pack');
    expect(await ids(other)).not.toContain('old-pack');
  });

  it('без старого пароля на сервере забирать нечего', async () => {
    const world = guest();
    const { cookie } = await register(world);
    expect((await session(world, cookie)).legacyAvailable).toBe(false);
    expect((await post(world, '/api/auth/claim-legacy', { password: '' }, { cookie })).status).toBe(409);
  });
});

describe('вход через Google', () => {
  function googleWorld(profile: Record<string, unknown>): World {
    const world = guest();
    world.google = { clientId: 'client', clientSecret: 'secret' };
    world.net = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) return Response.json({ access_token: 'token' });
      if (url.includes('userinfo')) return Response.json(profile);
      return new Response('нет', { status: 404 });
    }) as typeof fetch;
    return world;
  }

  async function googleLogin(world: World): Promise<Response> {
    const start = await world.fetch(`${base}/api/auth/google?next=/games`);
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get('location') ?? '');
    expect(location.host).toBe('accounts.google.com');
    const state = location.searchParams.get('state');
    const cookie = cookieOf(start);
    return world.fetch(`${base}/api/auth/google/callback?code=abc&state=${state}`, { headers: { cookie } });
  }

  it('создаёт аккаунт и возвращает туда, откуда пришли', async () => {
    const world = googleWorld({ sub: 'g-1', email: 'G@Example.com', email_verified: true, name: 'Гугл' });
    expect((await session(world)).google).toBe(true);
    const done = await googleLogin(world);
    expect(done.status).toBe(302);
    expect(done.headers.get('location')).toBe('/games');
    const sessionCookie = done.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith('svoyak_session='))
      ?.split(';')[0];
    expect((await session(world, sessionCookie)).user).toMatchObject({ email: 'g@example.com', methods: ['google'] });
  });

  it('привязывается к аккаунту с той же подтверждённой почтой', async () => {
    const world = googleWorld({ sub: 'g-2', email: 'ali@example.com', email_verified: true, name: 'Алихан' });
    await register(world);
    const done = await googleLogin(world);
    const sessionCookie = done.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith('svoyak_session='))
      ?.split(';')[0];
    expect((await session(world, sessionCookie)).user?.methods).toEqual(['password', 'google']);
  });

  it('не пускает с чужим state', async () => {
    const world = googleWorld({ sub: 'g-3', email: 'x@example.com', email_verified: true });
    const start = await world.fetch(`${base}/api/auth/google`);
    const done = await world.fetch(`${base}/api/auth/google/callback?code=abc&state=подделка`, {
      headers: { cookie: cookieOf(start) },
    });
    expect(done.headers.get('location')).toMatch(/^\/login\?error=/);
    expect(done.headers.getSetCookie().some((cookie) => cookie.startsWith('svoyak_session='))).toBe(false);
  });

  it('не уводит на чужой сайт после входа', async () => {
    const world = googleWorld({ sub: 'g-4', email: 'y@example.com', email_verified: true });
    const start = await world.fetch(`${base}/api/auth/google?next=//evil.example`);
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
    const done = await world.fetch(`${base}/api/auth/google/callback?code=abc&state=${state}`, {
      headers: { cookie: cookieOf(start) },
    });
    expect(done.headers.get('location')).toBe('/');
  });
});

describe('вход через Apple', () => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const idToken = (claims: Record<string, unknown>) => `${b64({ alg: 'RS256' })}.${b64(claims)}.подпись`;

  async function appleWorld(claimsFor: (nonce: string) => Record<string, unknown>) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as { publicKey: CryptoKey; privateKey: CryptoKey };
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
    const world = guest();
    world.apple = {
      clientId: 'com.svoyak.web',
      teamId: 'TEAM123',
      keyId: 'KEY123',
      privateKey: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----`,
    };
    const secrets: string[] = [];
    let nonce = '';
    world.net = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) !== 'https://appleid.apple.com/auth/token') return new Response('нет', { status: 404 });
      secrets.push(new URLSearchParams(String(init?.body)).get('client_secret') ?? '');
      return Response.json({ id_token: idToken(claimsFor(nonce)) });
    }) as typeof fetch;
    return { world, secrets, publicKey: pair.publicKey, setNonce: (value: string) => (nonce = value) };
  }

  const baseClaims = (nonce: string) => ({
    iss: 'https://appleid.apple.com',
    aud: 'com.svoyak.web',
    exp: Math.floor(Date.now() / 1000) + 600,
    sub: 'apple-1',
    email: 'relay@privaterelay.appleid.com',
    email_verified: 'true',
    nonce,
  });

  async function appleLogin(
    setup: Awaited<ReturnType<typeof appleWorld>>,
    form: Record<string, string> = {},
  ): Promise<Response> {
    const start = await setup.world.fetch(`${base}/api/auth/apple?next=/editor`);
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get('location') ?? '');
    expect(location.host).toBe('appleid.apple.com');
    expect(location.searchParams.get('response_mode')).toBe('form_post');
    expect(start.headers.get('set-cookie')).toContain('SameSite=None');
    setup.setNonce(location.searchParams.get('nonce') ?? '');
    const body = new URLSearchParams({ code: 'abc', state: location.searchParams.get('state') ?? '', ...form });
    return setup.world.fetch(`${base}/api/auth/apple/callback`, {
      method: 'POST',
      headers: {
        cookie: cookieOf(start),
        origin: 'https://appleid.apple.com',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    });
  }

  const sessionFrom = (response: Response) =>
    response.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith('svoyak_session='))
      ?.split(';')[0];

  it('создаёт аккаунт с именем из первой формы и возвращает обратно', async () => {
    const setup = await appleWorld(baseClaims);
    expect((await session(setup.world)).apple).toBe(true);
    const done = await appleLogin(setup, { user: JSON.stringify({ name: { firstName: 'Алихан', lastName: 'Н.' } }) });
    expect(done.status).toBe(302);
    expect(done.headers.get('location')).toBe('/editor');
    expect((await session(setup.world, sessionFrom(done))).user).toMatchObject({
      email: 'relay@privaterelay.appleid.com',
      name: 'Алихан Н.',
      methods: ['apple'],
    });
  });

  it('подписывает client_secret ключом .p8 по правилам Apple', async () => {
    const setup = await appleWorld(baseClaims);
    await appleLogin(setup);
    const [secret] = setup.secrets;
    const [header, payload, signature] = (secret ?? '').split('.');
    expect(JSON.parse(Buffer.from(header ?? '', 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY123' });
    expect(JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())).toMatchObject({
      iss: 'TEAM123',
      aud: 'https://appleid.apple.com',
      sub: 'com.svoyak.web',
    });
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      setup.publicKey,
      Buffer.from(signature ?? '', 'base64url'),
      new TextEncoder().encode(`${header}.${payload}`),
    );
    expect(valid).toBe(true);
  });

  it('не пускает, если nonce или адресат в id_token чужие', async () => {
    for (const bad of [{ nonce: 'чужой' }, { aud: 'com.other.app' }, { exp: 1 }]) {
      const setup = await appleWorld((nonce) => ({ ...baseClaims(nonce), ...bad }));
      const done = await appleLogin(setup);
      expect(done.headers.get('location')).toMatch(/^\/login\?error=/);
      expect(sessionFrom(done)).toBeUndefined();
    }
  });

  it('не пускает с чужим state', async () => {
    const setup = await appleWorld(baseClaims);
    const start = await setup.world.fetch(`${base}/api/auth/apple`);
    const done = await setup.world.fetch(`${base}/api/auth/apple/callback`, {
      method: 'POST',
      headers: { cookie: cookieOf(start), 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: 'abc', state: 'подделка' }),
    });
    expect(done.headers.get('location')).toMatch(/^\/login\?error=/);
    expect(setup.secrets).toEqual([]);
  });

  it('привязывается к аккаунту с той же почтой', async () => {
    const setup = await appleWorld((nonce) => ({ ...baseClaims(nonce), email: 'ali@example.com' }));
    await register(setup.world);
    const done = await appleLogin(setup);
    expect((await session(setup.world, sessionFrom(done))).user?.methods).toEqual(['password', 'apple']);
  });
});
