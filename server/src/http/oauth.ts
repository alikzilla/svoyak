import { USER_STORAGE_BYTES, type OAuthProvider } from '@svoyak/shared';
import { LEGACY_LIBRARY, type ProviderProfile } from '../accounts/Accounts.js';
import type { ApiContext } from './api.js';
import { clearCookie, readCookie, sessionCookie, shortCookie } from './auth.js';

/**
 * Вход через Google и Apple: OAuth 2.0 Authorization Code на сервере.
 * Секреты провайдеров не покидают Worker, подлинность ответа держится на
 * `state` в короткой куке, у Apple — ещё и на `nonce` внутри `id_token`.
 */

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

export interface AppleConfig {
  /** Services ID из Apple Developer (например, `com.example.svoyak.web`). */
  clientId: string;
  teamId: string;
  /** ID ключа Sign in with Apple. */
  keyId: string;
  /** Содержимое файла `.p8` (PKCS#8 PEM). */
  privateKey: string;
}

const GOOGLE_COOKIE = 'svoyak_oauth';
const APPLE_COOKIE = 'svoyak_oauth_apple';

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo';

export const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_AUTH = 'https://appleid.apple.com/auth/authorize';
const APPLE_TOKEN = 'https://appleid.apple.com/auth/token';

/** Apple возвращает ведущего POST-формой со своего домена. */
export const APPLE_CALLBACK_ROUTE = 'POST /api/auth/apple/callback';

/** Куда вернуть после входа: только свой адрес, не `//чужой.сайт`. */
export const safeNext = (raw: string | null): string =>
  raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw.slice(0, 300) : '/';

const redirect = (location: string, cookies: string[] = []): Response => {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
};

const notConfigured = (name: string): Response =>
  new Response(JSON.stringify({ error: `Вход через ${name} не настроен` }), {
    status: 404,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

const base64url = (bytes: ArrayBuffer | Uint8Array): string => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const base64urlText = (text: string): string => base64url(new TextEncoder().encode(text));

function decodeBase64url(text: string): string {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/** Полезная нагрузка JWT без проверки подписи. */
export function jwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(decodeBase64url(part)) as unknown;
    return typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * `client_secret` для Apple — не постоянная строка, а JWT ES256, подписанный
 * ключом `.p8`. Живёт 5 минут: делаем свежий на каждый вход.
 */
export async function appleClientSecret(config: AppleConfig, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const pem = config.privateKey
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = base64urlText(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const payload = base64urlText(
    JSON.stringify({ iss: config.teamId, iat: nowSeconds, exp: nowSeconds + 300, aud: APPLE_ISSUER, sub: config.clientId }),
  );
  // WebCrypto отдаёт подпись ECDSA как r‖s — ровно то, что ждёт JWS.
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${base64url(signature)}`;
}

/** Профиль получен: вход или регистрация, кука сессии, возврат туда, откуда пришли. */
async function finish(
  ctx: ApiContext,
  provider: OAuthProvider,
  profile: ProviderProfile,
  next: string,
  secure: boolean,
  cookies: string[],
  fail: (reason: string) => Response,
): Promise<Response> {
  const result = await ctx.accounts.loginWithProvider(provider, profile);
  if (typeof result === 'string') return fail(result);
  if (result.libraryKey !== LEGACY_LIBRARY) await ctx.libraryFor(result.libraryKey).setBudget(USER_STORAGE_BYTES);
  return redirect(safeNext(next), [...cookies, sessionCookie(result.token, secure)]);
}

const failWith =
  (cookies: string[]) =>
  (reason: string): Response =>
    redirect(`/login?error=${encodeURIComponent(reason)}`, cookies);

/** Адреса входа через провайдеров; null — адрес не отсюда. */
export async function oauthRoute(
  request: Request,
  ctx: ApiContext,
  route: string,
  url: URL,
  secure: boolean,
): Promise<Response | null> {
  const net = ctx.fetch ?? fetch;

  if (route === 'GET /api/auth/google') {
    if (!ctx.google) return notConfigured('Google');
    const state = crypto.randomUUID();
    const target = new URL(GOOGLE_AUTH);
    target.searchParams.set('client_id', ctx.google.clientId);
    target.searchParams.set('redirect_uri', `${url.origin}/api/auth/google/callback`);
    target.searchParams.set('response_type', 'code');
    target.searchParams.set('scope', 'openid email profile');
    target.searchParams.set('state', state);
    target.searchParams.set('prompt', 'select_account');
    const next = safeNext(url.searchParams.get('next'));
    return redirect(target.toString(), [shortCookie(GOOGLE_COOKIE, `${state}|${next}`, secure)]);
  }

  if (route === 'GET /api/auth/google/callback') {
    if (!ctx.google) return notConfigured('Google');
    const [expected, next = '/'] = (readCookie(request, GOOGLE_COOKIE) ?? '').split('|');
    const clear = clearCookie(GOOGLE_COOKIE, secure).replace('Path=/', 'Path=/api/auth');
    const fail = failWith([clear]);
    const code = url.searchParams.get('code');
    if (!expected || url.searchParams.get('state') !== expected) return fail('Вход через Google устарел, попробуйте ещё раз');
    if (!code) return fail('Google не пустил: вход отменён');
    const tokenResponse = await net(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: ctx.google.clientId,
        client_secret: ctx.google.clientSecret,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenResponse.ok) return fail('Google не подтвердил вход');
    const { access_token: accessToken } = (await tokenResponse.json()) as { access_token?: string };
    if (!accessToken) return fail('Google не подтвердил вход');
    const profileResponse = await net(GOOGLE_USERINFO, { headers: { authorization: `Bearer ${accessToken}` } });
    if (!profileResponse.ok) return fail('Не удалось получить профиль Google');
    const profile = (await profileResponse.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
    if (!profile.sub || !profile.email) return fail('Google не отдал почту');
    return finish(
      ctx,
      'google',
      { sub: profile.sub, email: profile.email, emailVerified: profile.email_verified === true, name: profile.name ?? '' },
      next,
      secure,
      [clear],
      fail,
    );
  }

  if (route === 'GET /api/auth/apple') {
    if (!ctx.apple) return notConfigured('Apple');
    const state = crypto.randomUUID();
    const nonce = crypto.randomUUID();
    const target = new URL(APPLE_AUTH);
    target.searchParams.set('client_id', ctx.apple.clientId);
    target.searchParams.set('redirect_uri', `${url.origin}/api/auth/apple/callback`);
    target.searchParams.set('response_type', 'code');
    // С именем и почтой Apple отвечает только POST-формой.
    target.searchParams.set('response_mode', 'form_post');
    target.searchParams.set('scope', 'name email');
    target.searchParams.set('state', state);
    target.searchParams.set('nonce', nonce);
    const next = safeNext(url.searchParams.get('next'));
    // Форма приходит с домена Apple: кука с SameSite=Lax до нас бы не дошла.
    const cookie = `${APPLE_COOKIE}=${encodeURIComponent(`${state}|${nonce}|${next}`)}; Path=/api/auth; HttpOnly; SameSite=None; Secure; Max-Age=600`;
    return redirect(target.toString(), [cookie]);
  }

  if (route === APPLE_CALLBACK_ROUTE) {
    if (!ctx.apple) return notConfigured('Apple');
    const [expectedState, expectedNonce, next = '/'] = (readCookie(request, APPLE_COOKIE) ?? '').split('|');
    const clear = `${APPLE_COOKIE}=; Path=/api/auth; HttpOnly; SameSite=None; Secure; Max-Age=0`;
    const fail = failWith([clear]);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return fail('Apple прислал непонятный ответ');
    }
    const field = (name: string): string | null => {
      const value = form.get(name);
      return typeof value === 'string' ? value : null;
    };
    if (!expectedState || field('state') !== expectedState) return fail('Вход через Apple устарел, попробуйте ещё раз');
    const code = field('code');
    if (!code) return fail('Apple не пустил: вход отменён');

    const tokenResponse = await net(APPLE_TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: ctx.apple.clientId,
        client_secret: await appleClientSecret(ctx.apple),
        redirect_uri: `${url.origin}/api/auth/apple/callback`,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenResponse.ok) return fail('Apple не подтвердил вход');
    const { id_token: idToken } = (await tokenResponse.json()) as { id_token?: string };
    // id_token пришёл прямо от Apple по HTTPS в ответ на наш подписанный запрос,
    // поэтому подпись можно не проверять (OpenID Connect Core, 3.1.3.7), а
    // издателя, адресата, срок и nonce — проверяем.
    const claims = idToken ? jwtPayload(idToken) : null;
    if (
      !claims ||
      claims['iss'] !== APPLE_ISSUER ||
      claims['aud'] !== ctx.apple.clientId ||
      typeof claims['exp'] !== 'number' ||
      claims['exp'] * 1000 < Date.now() ||
      claims['nonce'] !== expectedNonce
    ) {
      return fail('Apple не подтвердил вход');
    }
    const sub = claims['sub'];
    const email = claims['email'];
    if (typeof sub !== 'string' || typeof email !== 'string') return fail('Apple не отдал почту');

    // Имя Apple присылает только при самом первом входе, полем формы `user`.
    let name = '';
    try {
      const user = JSON.parse(field('user') ?? '{}') as { name?: { firstName?: string; lastName?: string } };
      name = [user.name?.firstName, user.name?.lastName].filter(Boolean).join(' ');
    } catch {
      name = '';
    }
    const verified = claims['email_verified'] === true || claims['email_verified'] === 'true';
    return finish(ctx, 'apple', { sub, email, emailVerified: verified, name }, next, secure, [clear], fail);
  }

  return null;
}
