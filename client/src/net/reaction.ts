import { useCallback, useEffect, useRef } from 'react';

/**
 * Время реакции для честной кнопки. Засекаем момент, когда кнопка загорелась
 * именно на этом экране, — тогда скорость интернета не влияет на то, кто
 * первый: у игрока на медленном 4G кнопка загорается позже, но и отсчёт его
 * реакции начинается позже. Часы — `performance.now()`: они не прыгают, когда
 * телефон подводит системное время.
 */
export function useBuzzerReaction(lit: boolean): () => number | null {
  const litSince = useRef<number | null>(null);

  // Эффект срабатывает после отрисовки — ровно тогда, когда игрок видит кнопку.
  useEffect(() => {
    litSince.current = lit ? performance.now() : null;
  }, [lit]);

  return useCallback((): number | null => {
    const since = litSince.current;
    return since === null ? null : Math.max(0, Math.round(performance.now() - since));
  }, []);
}
