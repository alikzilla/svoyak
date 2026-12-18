import { useEffect, useId, useRef } from 'react';
import { markAdScriptsLoaded, useConsent } from '../legal/consent.js';
import { ADS, type AdPlacement, type AdsConfig } from './config.js';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
    yaContextCb?: Array<() => void>;
    Ya?: { Context: { AdvManager: { render: (options: { blockId: string; renderTo: string }) => void } } };
  }
}

/** Скрипт сети грузим один раз и только после согласия на рекламные cookies. */
let scriptRequested = false;
function loadNetwork(config: AdsConfig): void {
  if (scriptRequested) return;
  scriptRequested = true;
  markAdScriptsLoaded();
  const script = document.createElement('script');
  script.async = true;
  if (config.mode === 'adsense' && config.client) {
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${config.client}`;
    script.crossOrigin = 'anonymous';
  } else if (config.mode === 'yandex') {
    window.yaContextCb = window.yaContextCb ?? [];
    script.src = 'https://yandex.ru/ads/system/context.js';
  } else {
    return;
  }
  document.head.appendChild(script);
}

interface AdSlotProps {
  placement: AdPlacement;
  /** `scene` — на ярком игровом фоне, `ws` — на спокойных рабочих экранах. */
  tone?: 'scene' | 'ws';
  className?: string;
}

/**
 * Место под баннер. Ничего не рисует, пока реклама не настроена или человек
 * не согласился на рекламные cookies. Подпись «Реклама» обязательна по
 * законам о рекламе в России и Казахстане — не убирайте её.
 */
export function AdSlot({ placement, tone = 'scene', className = '' }: AdSlotProps) {
  const consent = useConsent();
  const slot = ADS.slots[placement];
  const preview = ADS.mode === 'preview';
  const live = !preview && ADS.mode !== null && slot !== undefined && consent?.ads === true;

  if (!slot || (!preview && !live)) return null;

  const frame =
    tone === 'scene'
      ? 'ink-border bg-card/90 text-ink rounded-2xl p-2'
      : 'border-ws-line bg-ws-surface text-ws-soft rounded-lg border p-2';

  return (
    <aside aria-label="Реклама" className={`grid w-full gap-1 ${frame} ${className}`}>
      <span className="font-body text-[0.6875rem] font-bold tracking-wide uppercase opacity-60">Реклама</span>
      {preview ? (
        <div className="grid min-h-[90px] place-items-center rounded-xl border-2 border-dashed border-current/30 text-sm font-bold opacity-60">
          место для баннера · {placement}
        </div>
      ) : (
        <LiveAd slot={slot} />
      )}
    </aside>
  );
}

function LiveAd({ slot }: { slot: string }) {
  const id = `ad-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const pushed = useRef(false);

  useEffect(() => {
    loadNetwork(ADS);
    if (pushed.current) return;
    pushed.current = true;
    try {
      if (ADS.mode === 'adsense') {
        (window.adsbygoogle = window.adsbygoogle ?? []).push({});
      } else if (ADS.mode === 'yandex') {
        (window.yaContextCb = window.yaContextCb ?? []).push(() => {
          window.Ya?.Context.AdvManager.render({ blockId: slot, renderTo: id });
        });
      }
    } catch {
      // Блокировщик рекламы или сбой сети — место просто останется пустым.
    }
  }, [id, slot]);

  if (ADS.mode === 'adsense') {
    return (
      <ins
        className="adsbygoogle block min-h-[90px] w-full"
        data-ad-client={ADS.client ?? undefined}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    );
  }
  return <div id={id} className="min-h-[90px] w-full" />;
}
