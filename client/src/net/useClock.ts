import { useCallback, useEffect, useRef } from 'react';
import type { ClockPong } from '@svoyak/shared';
import { socket } from './socket.js';

export interface ClockReading {
  /** Смещение часов клиента относительно сервера, мс. */
  offset: number;
  /** Минимальный измеренный RTT, мс. */
  minRtt: number;
}

const SAMPLES = 10;
/** Первые замеры — часто, чтобы часы сошлись за секунды. */
const FAST_MS = 2000;
const FAST_SAMPLES = 5;
/** Дальше — редко. Каждый замер — два сообщения в комнату, а бесплатные лимиты
 *  Cloudflare считают их за сутки: при замере раз в 2 с десять экранов дают
 *  ~36 000 сообщений в час. Лучший из десяти замеров по-прежнему покрывает
 *  последние полторы минуты. */
const SLOW_MS = 10_000;

/** Синхронизация часов для честной кнопки: держим лучшее измерение из последних десяти. */
export function useClock(): { read: () => ClockReading } {
  const samples = useRef<Array<{ offset: number; rtt: number }>>([]);

  useEffect(() => {
    const ping = (): void => {
      const t0 = Date.now();
      socket.emit('clock:ping', { t0 }, (pong: ClockPong) => {
        // Сервер мерит пинг по своим часам: возвращаем метку сразу же.
        if (pong.probe) socket.emit('clock:probe', { probe: pong.probe });
        const t1 = Date.now();
        const rtt = t1 - pong.t0;
        // Предполагаем симметричную задержку: серверное время в момент ответа + половина RTT.
        const offset = pong.tServer + rtt / 2 - t1;
        samples.current = [...samples.current, { offset, rtt }].slice(-SAMPLES);
      });
    };

    let fastLeft = FAST_SAMPLES;
    let timer: number | undefined;
    const tick = (): void => {
      ping();
      fastLeft = Math.max(0, fastLeft - 1);
      timer = window.setTimeout(tick, fastLeft > 0 ? FAST_MS : SLOW_MS);
    };
    // Новое соединение сервер мерит с нуля, а проснувшийся телефон мог сменить
    // сеть: в обоих случаях снова несколько быстрых замеров.
    const burst = (): void => {
      window.clearTimeout(timer);
      fastLeft = FAST_SAMPLES;
      tick();
    };
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') burst();
    };

    tick();
    socket.on('connect', burst);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      socket.off('connect', burst);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Стабильная ссылка: общий экран читает часы из цикла анимации, и новая
  // функция на каждый рендер перезапускала бы этот цикл.
  const read = useCallback((): ClockReading => {
    const best = samples.current.reduce<{ offset: number; rtt: number } | null>(
      (acc, sample) => (acc === null || sample.rtt < acc.rtt ? sample : acc),
      null,
    );
    return { offset: best?.offset ?? 0, minRtt: best?.rtt ?? 0 };
  }, []);

  return { read };
}
