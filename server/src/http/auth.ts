/**
 * Пароль ведущего. На сайте в интернете редактор, паки с ответами и создание
 * комнат закрыты паролем; игрокам и общему экрану он не нужен. Без пароля в
 * настройках (локальный запуск) всё открыто, как раньше дома.
 *
 * В куке лежит не пароль, а подпись: HMAC-SHA256 от постоянной строки на ключе
 * из пароля. Сменили пароль — все старые входы перестали действовать.
 */
export const AUTH_COOKIE = 'svoyak_host';
const SIGNED_TEXT = 'svoyak-host-v1';
/** Год: ведущий входит один раз на своём ноутбуке. */
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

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

export async function isHost(request: Request, password: string | undefined): Promise<boolean> {
  if (!password) return true;
  const cookie = readCookie(request, AUTH_COOKIE);
  if (!cookie) return false;
  return sameText(cookie, await sign(password));
}

export async function checkPassword(attempt: unknown, password: string | undefined): Promise<boolean> {
  if (!password) return true;
  if (typeof attempt !== 'string' || attempt.length > 200) return false;
  return sameText(await sign(attempt), await sign(password));
}

export async function loginCookie(password: string, secure: boolean): Promise<string> {
  return [
    `${AUTH_COOKIE}=${await sign(password)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${MAX_AGE_SECONDS}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function logoutCookie(secure: boolean): string {
  return [`${AUTH_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0', ...(secure ? ['Secure'] : [])].join(
    '; ',
  );
}
