import { useEffect, useState } from 'react';

/**
 * «Спокойный режим»: без покачиваний, пружин и плывущих каракуль. Для
 * слабого ноутбука, трансляции и тех, кого укачивает. Системная настройка
 * «уменьшить движение» включает то же самое сама.
 */
const KEY = 'svoyak:calm';
const listeners = new Set<(calm: boolean) => void>();

export function readCalm(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** Класс `calm` на <html> гасит CSS-анимации, MotionConfig — пружины. */
export function applyCalm(calm: boolean): void {
  document.documentElement.classList.toggle('calm', calm);
}

export function setCalm(calm: boolean): void {
  try {
    if (calm) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Без хранилища выбор проживёт до перезагрузки.
  }
  applyCalm(calm);
  for (const listener of listeners) listener(calm);
}

export function useCalm(): boolean {
  const [calm, setState] = useState(readCalm);
  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return calm;
}
