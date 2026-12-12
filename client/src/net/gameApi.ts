import type { ComposeRequest, ComposeResponse, Pack, PackSummary } from '@svoyak/shared';
import { fetchPack } from '../editor/api.js';

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    const message =
      typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `Ошибка ${response.status}`;
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export const fetchPacks = async (): Promise<PackSummary[]> =>
  (await json<{ packs: PackSummary[] }>(await fetch('/api/packs'))).packs;

/** Черновик состава игры. Считает сервер: только он знает содержимое паков. */
export const composeGame = async (request: ComposeRequest): Promise<ComposeResponse> =>
  json<ComposeResponse>(
    await fetch('/api/compose', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    }),
  );

/** Достаёт пак целиком по id. */
export type PackLoader = (id: string) => Promise<Pack>;

/**
 * Облачные паки для сборки состава на клиенте — с кешем на время экрана:
 * перемешать или поменять размер игры не значит качать паки заново.
 * Неудачная загрузка не кешируется — следующая попытка спросит снова.
 */
export function cloudPackCache(load: PackLoader = fetchPack): PackLoader {
  const cache = new Map<string, Promise<Pack>>();
  return (id) => {
    let pending = cache.get(id);
    if (!pending) {
      pending = load(id);
      cache.set(id, pending);
      pending.catch(() => cache.delete(id));
    }
    return pending;
  };
}
