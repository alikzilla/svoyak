import { useEffect, useState } from 'react';
import type { NearbyRoom } from '@svoyak/shared';

/** Как часто спрашиваем: ведущий создаёт комнату, гость уже смотрит в экран. */
const POLL_MS = 4000;

export async function fetchNearby(): Promise<NearbyRoom[]> {
  const response = await fetch('/api/nearby', { credentials: 'same-origin' });
  if (!response.ok) return [];
  const body = (await response.json()) as { rooms?: NearbyRoom[] };
  return Array.isArray(body.rooms) ? body.rooms : [];
}

/**
 * Комнаты в той же Wi-Fi, что и это устройство. null — ещё не знаем.
 * Пока вкладка скрыта, не спрашиваем: телефон в кармане не тратит батарею.
 */
export function useNearbyRooms(enabled = true): NearbyRoom[] | null {
  const [rooms, setRooms] = useState<NearbyRoom[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: number | null = null;

    const tick = async (): Promise<void> => {
      if (document.visibilityState === 'visible') {
        const next = await fetchNearby().catch(() => null);
        if (!alive) return;
        if (next) setRooms(next);
      }
      if (alive) timer = window.setTimeout(() => void tick(), POLL_MS);
    };
    const wake = (): void => {
      if (document.visibilityState !== 'visible' || !alive) return;
      if (timer !== null) window.clearTimeout(timer);
      void tick();
    };

    void tick();
    document.addEventListener('visibilitychange', wake);
    return () => {
      alive = false;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [enabled]);

  return rooms;
}
