import { useEffect, useState } from 'react';
import type { GameMode, Role } from '@svoyak/shared';

export interface Session {
  role: Role;
  code: string;
  token: string;
  playerId: string | null;
  name?: string;
  /** Ведущему: в каком режиме создана комната. */
  mode?: GameMode;
  /** Ведущему в режиме «в одной сети»: удалось ли показать комнату гостям сети. */
  nearby?: boolean;
}

// Своя запись на каждую роль. Ведущий с ноутбука часто открывает тут же общий
// экран или заходит игроком проверить — с одним ключом вход игроком затирал
// сессию ведущего, а закрытие комнаты на табло стирало её совсем, и после
// перезагрузки ведущий терял управление.
/** Сессия сохранена: экраны, что показывают её поля, перечитывают их. */
const SESSION_EVENT = 'svoyak:session';

const keyFor = (role: Role): string => `svoyak:session:${role}`;

export function saveSession(session: Session): void {
  try {
    localStorage.setItem(keyFor(session.role), JSON.stringify(session));
  } catch {
    // приватный режим браузера — переживём, просто не переподключимся автоматически
  }
  window.dispatchEvent(new Event(SESSION_EVENT));
}

export function loadSession(role: Role): Session | null {
  try {
    const raw = localStorage.getItem(keyFor(role));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const session = parsed as Partial<Session>;
    if (session.role !== role || !session.code || !session.token) return null;
    return {
      role: session.role,
      code: session.code,
      token: session.token,
      playerId: session.playerId ?? null,
      ...(session.name !== undefined ? { name: session.name } : {}),
      ...(session.mode === 'online' || session.mode === 'nearby' ? { mode: session.mode } : {}),
      ...(typeof session.nearby === 'boolean' ? { nearby: session.nearby } : {}),
    };
  } catch {
    return null;
  }
}

export function clearSession(role: Role): void {
  try {
    localStorage.removeItem(keyFor(role));
  } catch {
    // нечего чистить
  }
}

/** Сессия роли, которая обновляется при каждом `saveSession`. */
export function useStoredSession(role: Role): Session | null {
  const [session, setSession] = useState(() => loadSession(role));
  useEffect(() => {
    const reread = (): void => setSession(loadSession(role));
    // Сессию могли сохранить между первой отрисовкой и подпиской.
    reread();
    window.addEventListener(SESSION_EVENT, reread);
    return () => window.removeEventListener(SESSION_EVENT, reread);
  }, [role]);
  return session;
}
