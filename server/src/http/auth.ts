/**
 * Куки и проверки входа. Аккаунты живут в `accounts/Accounts.ts`; здесь —
 * то, что нужно HTTP: куки сессии и проверка старого пароля ведущего, которым
 * хозяин забирает библиотеку, жившую на сайте до аккаунтов.
 */
const SIGNED_TEXT = 'svoyak-host-v1';

const encoder = new TextEncoder();

async function sign(password: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(SIGNED_TEXT));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Сравнение за одно и то же время, чтобы подпись нельзя было подобрать по задержке. */
function sameText(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export async function checkPassword(attempt: unknown, password: string | undefined): Promise<boolean> {
  if (!password) return false;
  if (typeof attempt !== 'string' || attempt.length > 200) return false;
  return sameText(await sign(attempt), await sign(password));
}

/** Кука сессии ведущего: внутри случайный секрет, на сервере — только его хэш. */
export const SESSION_COOKIE = 'svoyak_session';
const SESSION_MAX_AGE_SECONDS = 60 * 24 * 60 * 60;

export function sessionCookie(token: string, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearCookie(name: string, secure: boolean): string {
  return [`${name}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0', ...(secure ? ['Secure'] : [])].join('; ');
}

/** Короткоживущая кука для входа через Google: state против подделки запроса. */
export function shortCookie(name: string, value: string, secure: boolean): string {
  return [`${name}=${encodeURIComponent(value)}`, 'Path=/api/auth', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600', ...(secure ? ['Secure'] : [])].join('; ');
}
