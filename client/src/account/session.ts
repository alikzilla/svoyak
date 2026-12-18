import { useEffect, useState } from 'react';
import type { AccountUser, SessionInfo } from '@svoyak/shared';

/**
 * Кто вошёл. Один запрос на вкладку: экраны и верхняя полоса читают общий
 * снимок, а вход и выход обновляют его у всех подписчиков сразу.
 */
export type SessionState = { status: 'loading' } | { status: 'offline' } | ({ status: 'ready' } & SessionInfo);

let current: SessionState = { status: 'loading' };
let pending: Promise<void> | null = null;
const listeners = new Set<(state: SessionState) => void>();

function publish(state: SessionState): void {
  current = state;
  for (const listener of listeners) listener(state);
}

export function refreshSession(): Promise<void> {
  pending = fetch('/api/session', { credentials: 'same-origin' })
    .then(async (response) => {
      if (!response.ok) throw new Error(String(response.status));
      publish({ status: 'ready', ...((await response.json()) as SessionInfo) });
    })
    .catch(() => publish({ status: 'offline' }));
  return pending;
}

export function useSession(): SessionState {
  const [state, setState] = useState(current);
  useEffect(() => {
    listeners.add(setState);
    setState(current);
    if (current.status === 'loading' && !pending) void refreshSession();
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}

/** Ответ сервера с текстом ошибки для человека. */
async function send<T>(path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Нет связи с сервером');
  }
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? 'Не получилось');
  return data;
}

export async function register(email: string, password: string, name: string): Promise<AccountUser> {
  const { user } = await send<{ user: AccountUser }>('/api/auth/register', { email, password, name });
  await refreshSession();
  return user;
}

export async function login(email: string, password: string): Promise<AccountUser> {
  const { user } = await send<{ user: AccountUser }>('/api/auth/login', { email, password });
  await refreshSession();
  return user;
}

export async function logout(): Promise<void> {
  await send('/api/auth/logout', {});
  await refreshSession();
}

export async function claimLegacy(password: string): Promise<void> {
  await send('/api/auth/claim-legacy', { password });
  await refreshSession();
}

/** Куда вернуться после входа: только свой адрес. */
export const safeNext = (raw: string | null): string =>
  raw && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/host';
