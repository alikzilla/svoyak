import { useEffect, useRef, useState } from 'react';
import type { Media } from '@svoyak/shared';
import { retryDelay } from './mediaRetry.js';
import { isMissingSrc } from '../local/mediaProblem.js';

/** Где показываем медиа. От этого зависит, звучит оно или молчит.
 *  Звук в комнате один — общий экран. Телефоны и ведущий молчат, иначе каша. */
type Variant = 'board' | 'player' | 'host';

interface QuestionMediaProps {
  media: Media;
  variant: Variant;
  /** Подпись для картинки. Обычно — текст вопроса. */
  alt?: string;
}

const GAME_FRAME = 'ink-border overflow-hidden rounded-2xl bg-black/20';
/** У ведущего — рабочее место, а не игра: тонкая рамка вместо маркерной. */
const HOST_FRAME = 'w-fit max-w-full overflow-hidden rounded-lg border border-ws-line bg-ws-sunken';
const frame = (variant: Variant): string => (variant === 'host' ? HOST_FRAME : GAME_FRAME);

const isInternal = (src: string): boolean => src.startsWith('/');

/**
 * Файл локального пака заливается уже после начала игры, так что первый запрос
 * может не найти его. Пока не нашёл — «Загружается…» и повтор раз в 3 с с новым
 * адресом (иначе браузер отдаст прошлый неудачный ответ). Внешние адреса —
 * как раньше: ошибка остаётся ошибкой.
 */
function useMediaRetry(src: string): {
  src: string;
  waiting: boolean;
  onError: () => void;
  onReady: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  /** Сколько раз файл не нашёлся: каждая свежая ошибка планирует ровно одну замену адреса. */
  const [errors, setErrors] = useState(0);

  useEffect(() => {
    setAttempt(0);
    setFailed(false);
    setErrors(0);
  }, [src]);

  useEffect(() => {
    if (errors === 0) return;
    // Адрес меняем только после новой ошибки: пока идёт загрузка, её не рвём.
    const timer = setTimeout(() => setAttempt((count) => count + 1), retryDelay(attempt));
    return () => clearTimeout(timer);
    // attempt намеренно не в зависимостях: смена адреса не должна планировать следующую.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors, src]);

  const retrying = isInternal(src) && !isMissingSrc(src);
  return {
    src: attempt > 0 ? `${src}${src.includes('?') ? '&' : '?'}r=${attempt}` : src,
    waiting: retrying && failed,
    onError: () => {
      if (!retrying) return;
      setFailed(true);
      setErrors((count) => count + 1);
    },
    onReady: () => setFailed(false),
  };
}

/** Вместо медиа: файл ещё летит в облако или в игру не попал. */
function MediaNote({ missing, variant }: { missing: boolean; variant: Variant }) {
  const text = missing ? 'Файл не попал в игру' : 'Загружается…';
  return (
    <div
      role="status"
      className={`${frame(variant)} mx-auto grid place-items-center px-6 text-center font-body min-h-24 min-w-48 py-4 font-bold`}
    >
      <span className={missing ? 'text-no opacity-90' : 'opacity-70'}>{text}</span>
    </div>
  );
}

export function QuestionMedia({ media, variant, alt = '' }: QuestionMediaProps) {
  if (isMissingSrc(media.src)) return <MediaNote missing variant={variant} />;
  if (media.kind === 'image') return <ImageMedia media={media} variant={variant} alt={alt} />;
  if (media.kind === 'video') return <VideoMedia media={media} variant={variant} />;
  return <AudioMedia media={media} variant={variant} />;
}

function ImageMedia({ media, variant, alt }: Required<QuestionMediaProps>) {
  const retry = useMediaRetry(media.src);
  return (
    <>
      {retry.waiting && <MediaNote missing={false} variant={variant} />}
      <div
        className={`${frame(variant)} mx-auto grid place-items-center ${retry.waiting ? 'hidden' : ''}`}
      >
        <img
          src={retry.src}
          alt={alt}
          onError={retry.onError}
          onLoad={retry.onReady}
          className={`${sizing(variant)} object-contain`}
        />
      </div>
    </>
  );
}

/** Высоту задаём явно: кадры из видео небольшие, и без этого картинка
 *  на общем экране остаётся марочкой в углу. */
function sizing(variant: Variant): string {
  if (variant === 'board') return 'h-[40dvh] max-h-[46dvh] w-auto max-w-full';
  if (variant === 'player') return 'h-[18dvh] max-h-[22dvh] w-auto max-w-full';
  return 'h-32 w-auto max-w-full';
}

function VideoMedia({ media, variant }: Omit<QuestionMediaProps, 'alt'>) {
  const ref = useRef<HTMLVideoElement>(null);
  const muted = variant !== 'board';
  const retry = useMediaRetry(media.src);
  const blocked = useAutoplay(ref, retry.src, muted);

  return (
    <>
      {retry.waiting && <MediaNote missing={false} variant={variant} />}
      <div
        className={`${frame(variant)} relative mx-auto grid place-items-center ${retry.waiting ? 'hidden' : ''}`}
      >
        <video
          ref={ref}
          src={retry.src}
          onError={retry.onError}
          onLoadedMetadata={retry.onReady}
          className={`${sizing(variant)} object-contain`}
          loop
          playsInline
          muted={muted}
          controls={variant === 'host'}
        />
        {blocked && <SoundGate onUnlock={() => void unmuteAndPlay(ref.current)} />}
      </div>
    </>
  );
}

function AudioMedia({ media, variant }: Omit<QuestionMediaProps, 'alt'>) {
  const ref = useRef<HTMLAudioElement>(null);
  // На телефонах и у ведущего аудиовопрос не звучит — его слышно с общего экрана.
  const silent = variant !== 'board';
  const retry = useMediaRetry(media.src);
  const blocked = useAutoplay(ref, retry.src, silent);

  if (variant === 'host') {
    return (
      <div className="border-ws-line bg-ws-sunken flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3">
        <span className="text-ws-soft text-sm">
          {retry.waiting ? 'Загружается…' : 'Аудиовопрос — звучит на общем экране'}
        </span>
        <audio
          src={retry.src}
          controls
          onError={retry.onError}
          onLoadedMetadata={retry.onReady}
          className={`ml-auto h-9 max-w-full ${retry.waiting ? 'hidden' : ''}`}
        />
      </div>
    );
  }

  if (silent) {
    return (
      <div className="ink-border bg-card/60 text-ink flex items-center gap-3 rounded-2xl px-4 py-3">
        <Equalizer animated={false} />
        <span className="font-body text-sm font-bold opacity-70">слушайте общий экран</span>
      </div>
    );
  }

  return (
    <div
      className={`${GAME_FRAME} relative mx-auto grid place-items-center bg-black/30 px-10 py-8`}
    >
      <audio
        ref={ref}
        src={retry.src}
        loop
        onError={retry.onError}
        onLoadedMetadata={retry.onReady}
      />
      {retry.waiting ? (
        <span className="font-body font-bold opacity-70">Загружается…</span>
      ) : (
        <Equalizer animated={!blocked} />
      )}
      {blocked && <SoundGate onUnlock={() => void unmuteAndPlay(ref.current)} />}
    </div>
  );
}

/** Полоски-эквалайзер: у аудиовопроса нет картинки, а пустая сцена выглядит как баг. */
function Equalizer({ animated }: { animated: boolean }) {
  const bars = [0, 1, 2, 3, 4, 5, 6];
  return (
    <div className="flex h-16 items-end gap-1.5" aria-hidden>
      {bars.map((bar) => (
        <span
          key={bar}
          className="bg-p4 ink-border w-3 rounded-full"
          style={{
            height: `${30 + ((bar * 37) % 70)}%`,
            animation: animated ? `eq 900ms ${bar * 90}ms ease-in-out infinite alternate` : 'none',
          }}
        />
      ))}
    </div>
  );
}

/** Браузер не дал автозапуск со звуком — нужен клик. Общий экран всё равно кликают. */
function SoundGate({ onUnlock }: { onUnlock: () => void }) {
  return (
    <button
      type="button"
      onClick={onUnlock}
      className="font-body absolute inset-0 grid place-items-center bg-black/50 text-lg font-bold text-white"
    >
      нажмите, чтобы включить звук
    </button>
  );
}

async function unmuteAndPlay(el: HTMLMediaElement | null): Promise<void> {
  if (!el) return;
  el.muted = false;
  el.currentTime = 0;
  try {
    await el.play();
  } catch {
    // не вышло — значит, не вышло; вопрос всё равно читает ведущий
  }
}

/** Запускает медиа при появлении вопроса. Возвращает true, если звук заблокирован
 *  автополитикой браузера и нужен клик. */
function useAutoplay(
  ref: { current: HTMLMediaElement | null },
  src: string,
  startMuted: boolean,
): boolean {
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setBlocked(false);
    el.muted = startMuted;
    el.currentTime = 0;

    let cancelled = false;
    void el.play().catch(() => {
      if (cancelled || startMuted) return;
      // Со звуком нельзя — покажем картинку молча и попросим клик.
      el.muted = true;
      void el
        .play()
        .then(() => {
          if (!cancelled) setBlocked(true);
        })
        .catch(() => {
          // файл ещё не залился — его догрузит повтор
        });
    });

    return () => {
      cancelled = true;
      el.pause();
    };
  }, [ref, src, startMuted]);

  return blocked;
}
