import { useEffect, useState } from 'react';

/**
 * Согласие на cookies. Необходимые (вход в аккаунт, сессия игрока и табло,
 * настройки) работают всегда: без них игра не идёт. Рекламные сети
 * подключаются только после «Принять все».
 *
 * Версия документа: если политика cookies меняется по сути, поднимите
 * CONSENT_VERSION, и баннер спросит всех заново.
 */
export const CONSENT_VERSION = 1;
const KEY = 'svoyak:consent';

export interface Consent {
  version: number;
  /** Рекламные и аналитические cookies сетей. */
  ads: boolean;
  /** Когда выбрали, мс с эпохи. */
  at: number;
}

/** Прочитать сохранённый выбор. null — человек ещё не отвечал или версия устарела. */
export function parseConsent(raw: string | null): Consent | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Consent>;
    if (value.version !== CONSENT_VERSION || typeof value.ads !== 'boolean' || typeof value.at !== 'number') {
      return null;
    }
    return { version: value.version, ads: value.ads, at: value.at };
  } catch {
    return null;
  }
}

const listeners = new Set<(consent: Consent | null) => void>();

export function readConsent(): Consent | null {
  try {
    return parseConsent(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function setConsent(ads: boolean): void {
  const consent: Consent = { version: CONSENT_VERSION, ads, at: Date.now() };
  try {
    localStorage.setItem(KEY, JSON.stringify(consent));
  } catch {
    // Без хранилища выбор проживёт до перезагрузки.
  }
  for (const listener of listeners) listener(consent);
  // Отказ после согласия: скрипты сети уже на странице, выгрузить их можно
  // только перезагрузкой. Делаем её сами, чтобы отказ работал сразу.
  if (!ads && loadedAdScripts) window.location.reload();
}

/** Загружены ли скрипты рекламной сети (ставит загрузчик рекламы). */
let loadedAdScripts = false;
export function markAdScriptsLoaded(): void {
  loadedAdScripts = true;
}

export function useConsent(): Consent | null {
  const [consent, setState] = useState(readConsent);
  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return consent;
}
