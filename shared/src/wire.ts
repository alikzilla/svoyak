/**
 * Формат сообщений по WebSocket между телефоном и комнатой. Своя тонкая
 * обёртка вместо Socket.IO: на Cloudflare комнату держит Durable Object, а он
 * говорит на голом WebSocket.
 *
 * Клиент → сервер: `{ e, d?, i? }` — событие, данные и номер запроса, если
 * клиент ждёт подтверждения.
 * Сервер → клиент: `{ a, r }` — подтверждение запроса номер `a` с результатом
 * `r`, либо `{ e, d }` — событие от сервера.
 */
export interface WireRequest {
  e: string;
  d?: unknown;
  i?: number;
}

export type WireMessage = { a: number; r: unknown } | { e: string; d: unknown };

/** Коды закрытия соединения сервером: клиенту не нужно переподключаться. */
export const CLOSE_ROOM_GONE = 4404;

export function parseWireRequest(raw: string): WireRequest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record['e'] !== 'string' || record['e'].length > 64) return null;
  const id = record['i'];
  if (id !== undefined && (typeof id !== 'number' || !Number.isSafeInteger(id))) return null;
  return { e: record['e'], ...('d' in record ? { d: record['d'] } : {}), ...(id !== undefined ? { i: id } : {}) };
}
