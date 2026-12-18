import { Link, useLocation } from 'react-router-dom';
import { ADS, adsLive } from '../ads/config.js';
import { setConsent, useConsent } from './consent.js';

/** Экраны, где баннер мешал бы игре: телефон с кнопкой и телевизор, на котором никто ничего не нажимает. */
const QUIET_ROUTES = ['/play', '/board'];

/**
 * Баннер согласия на cookies. Появляется, только когда на сайте включена
 * реклама: необходимые cookies согласия не требуют, а без рекламы других нет.
 * Пока человек не ответил, рекламные скрипты не грузятся.
 */
export function CookieBanner() {
  const consent = useConsent();
  const { pathname } = useLocation();

  if (consent !== null) return null;
  if (!adsLive(ADS) && ADS.mode !== 'preview') return null;
  if (QUIET_ROUTES.includes(pathname)) return null;

  return (
    <div
      role="region"
      aria-label="Согласие на cookies"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div
        className="ink-border bg-card text-ink font-body pointer-events-auto grid w-full max-w-2xl gap-3 rounded-2xl p-4 text-sm sm:flex sm:items-center"
        style={{ boxShadow: '5px 5px 0 #1a1a1a' }}
      >
        <p className="flex-1 font-semibold text-pretty">
          Мы используем cookies: необходимые — чтобы вы оставались в аккаунте и в игре, рекламные — чтобы
          показывать баннеры, которые оплачивают сервер.{' '}
          <Link to="/cookies" className="underline underline-offset-2">
            Подробнее
          </Link>
        </p>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setConsent(false)}
            className="ink-border bg-paper rounded-xl border-2 px-3 py-2 font-bold"
          >
            Только необходимые
          </button>
          <button
            type="button"
            onClick={() => setConsent(true)}
            className="ink-border bg-p5 rounded-xl border-2 px-3 py-2 font-bold"
          >
            Принять все
          </button>
        </div>
      </div>
    </div>
  );
}
