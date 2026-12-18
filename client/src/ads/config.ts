import type { Phase } from '@svoyak/shared';

/**
 * Реклама: какая сеть и какие блоки. Всё приходит из переменных сборки
 * (`VITE_…` в настройках Cloudflare → Build → Variables), поэтому сменить сеть
 * или выключить рекламу можно без правки кода. Ни одной переменной — нет
 * рекламы, нет чужих скриптов и нет баннера cookies.
 *
 *   VITE_ADS_NETWORK   adsense | yandex
 *   VITE_ADSENSE_CLIENT  ca-pub-… (только для AdSense)
 *   VITE_AD_MENU       блок в главном меню
 *   VITE_AD_LOBBY      блок в лобби (экран ведущего и телефон игрока)
 *   VITE_AD_BREAK      блок между раундами и после игры
 *
 * Для AdSense блок — это `data-ad-slot` (цифры), для РСЯ — `R-A-…-N`.
 */

export type AdNetwork = 'adsense' | 'yandex';
/** `preview` — серые заглушки на местах баннеров, для разработки. */
export type AdMode = AdNetwork | 'preview';

/** Где может стоять баннер. Во время вопроса — нигде. */
export type AdPlacement = 'menu' | 'lobby' | 'break';

export interface AdsConfig {
  mode: AdMode | null;
  /** Издатель AdSense (`ca-pub-…`). */
  client: string | null;
  slots: Partial<Record<AdPlacement, string>>;
}

type Env = Record<string, string | boolean | undefined>;

const text = (value: string | boolean | undefined): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Разобрать переменные сборки. Неполная настройка не включает рекламу вовсе. */
export function readAdsConfig(env: Env): AdsConfig {
  const network = text(env['VITE_ADS_NETWORK'])?.toLowerCase() ?? null;
  const slots: Partial<Record<AdPlacement, string>> = {};
  for (const [placement, key] of [
    ['menu', 'VITE_AD_MENU'],
    ['lobby', 'VITE_AD_LOBBY'],
    ['break', 'VITE_AD_BREAK'],
  ] as const) {
    const slot = text(env[key]);
    if (slot) slots[placement] = slot;
  }
  const client = text(env['VITE_ADSENSE_CLIENT']);

  if (network === 'adsense' && client && /^ca-pub-\d+$/.test(client)) return { mode: 'adsense', client, slots };
  if (network === 'yandex') return { mode: 'yandex', client: null, slots };
  if (network === 'preview' || (network === null && env['DEV'] === true)) {
    return { mode: 'preview', client: null, slots: { menu: 'menu', lobby: 'lobby', break: 'break' } };
  }
  return { mode: null, client: null, slots: {} };
}

/** Есть ли реклама, на которую нужно спрашивать согласие. */
export const adsLive = (config: AdsConfig): boolean =>
  (config.mode === 'adsense' || config.mode === 'yandex') && Object.keys(config.slots).length > 0;

/**
 * Фазы игры, в которые можно показать баннер: лобби, конец раунда и итоги.
 * Всё остальное — вопрос, кнопка, торги, финал — без рекламы: она не должна
 * отвлекать от игры и тем более лежать под кнопкой ответа.
 */
const AD_PHASES: ReadonlySet<Phase> = new Set<Phase>(['lobby', 'round_end', 'results']);

export const adAllowedInPhase = (phase: Phase): boolean => AD_PHASES.has(phase);

/** Блок для места под рекламу в игре: лобби или перерыв, во время вопроса — null. */
export function gamePlacement(phase: Phase): AdPlacement | null {
  if (!adAllowedInPhase(phase)) return null;
  return phase === 'lobby' ? 'lobby' : 'break';
}

/** ads.txt для AdSense: без него Google режет показы. */
export function adsTxt(config: AdsConfig): string | null {
  if (config.mode !== 'adsense' || !config.client) return null;
  return `google.com, ${config.client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`;
}

// В vite.config.ts (Node) import.meta.env нет — там конфиг читают из loadEnv.
export const ADS: AdsConfig = readAdsConfig((import.meta.env ?? {}) as unknown as Env);
