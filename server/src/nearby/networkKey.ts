/**
 * «Одна сеть» глазами сервера: все устройства за одним роутером выходят в
 * интернет с одного адреса IPv4, а в IPv6 делят префикс /64. По нему и
 * узнаём, что гость сидит в той же Wi-Fi, что и ведущий.
 *
 * Сам адрес не храним: в объект сети уходит только хэш, а у локального
 * сервера (`npm run dev`, адреса вида 192.168.x.x) вся сеть — одна.
 */

/** Адрес из локальной сети или сам компьютер — значит, сервер запущен дома. */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a = 0, b = 0] = v4.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  const lower = ip.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
}

/** Раскрыть сокращённый IPv6 до восьми групп. null — это не IPv6. */
function expandIpv6(ip: string): string[] | null {
  const halves = ip.toLowerCase().split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => group.replace(/^0+(?=.)/, ''));
}

/** Часть адреса, общая для всей домашней сети. null — адрес не разобрать. */
export function networkOf(ip: string | null): string | null {
  const raw = ip?.trim() ?? '';
  if (raw === '') return null;
  if (isPrivateAddress(raw)) return 'lan';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(raw)) return `v4:${raw}`;
  const groups = expandIpv6(raw);
  return groups ? `v6:${groups.slice(0, 4).join(':')}` : null;
}

/** Ключ сети для хранилища: хэш, чтобы адреса гостей нигде не лежали. */
export async function networkKey(ip: string | null): Promise<string | null> {
  const network = networkOf(ip);
  if (network === null) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`svoyak-nearby:${network}`));
  return [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Адрес клиента так, как его видит Cloudflare. */
export function clientAddress(request: Request): string | null {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip');
}
