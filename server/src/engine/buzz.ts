import type { BuzzCandidate, RoomState } from '@svoyak/shared';

export interface BuzzTimeArgs {
  /** Сколько прошло на телефоне от того, как кнопка загорелась, до нажатия.
   *  null — игрок нажал, когда кнопка у него ещё не горела. */
  reactionMs: number | null;
  /** Серверное время, когда кнопка открылась (или открылась заново). */
  openedAt: number;
  /** Когда нажатие пришло на сервер. */
  receivedAt: number;
  /** Время пути туда и обратно до этого телефона, измеренное сервером. */
  rttMs: number;
}

/** Запас на дрожание сети сверх измеренного пинга. */
export const JITTER_SLACK_MS = 100;

/**
 * Нажатие в «общем» времени: будто кнопка загорелась у всех в один миг —
 * момент открытия плюс время реакции игрока. Так игрок со слабым интернетом,
 * у которого кнопка загорается позже, не проигрывает быстрому соседу по Wi-Fi.
 *
 * Время реакции присылает телефон, поэтому верим ему только в физически
 * возможных границах: реакция не дольше, чем прошло на сервере, и не короче,
 * чем прошло минус дорога туда и обратно (её сервер мерит сам). Жулик выиграет
 * не больше своего пинга и запаса на дрожание.
 *
 * `'early'` — телефон нажал до того, как увидел открытие: это фальстарт, даже
 * если пакет дошёл, когда кнопка уже открылась.
 */
export function adjustBuzzTime({ reactionMs, openedAt, receivedAt, rttMs }: BuzzTimeArgs): number | 'early' {
  if (reactionMs === null) return 'early';
  const elapsed = Math.max(0, receivedAt - openedAt);
  const fastestPossible = Math.max(0, elapsed - Math.max(0, rttMs) - JITTER_SLACK_MS);
  const reaction = Math.min(elapsed, Math.max(fastestPossible, reactionMs));
  return openedAt + reaction;
}

/** Окно сбора нажатий: столько ждём после первого, чтобы дошли нажатия с
 *  телефонов с медленным интернетом. */
export const GRACE_MIN_MS = 150;
export const GRACE_MAX_MS = 600;

export function graceWindowMs(rtts: number[], minimum = GRACE_MIN_MS): number {
  const slowest = rtts.reduce((max, rtt) => Math.max(max, rtt), 0);
  return Math.min(GRACE_MAX_MS, Math.max(minimum, Math.round(slowest + JITTER_SLACK_MS)));
}

/** Может ли игрок сейчас нажимать: не заблокирован фальстартом и ещё не отвечал. */
export function canBuzz(state: RoomState, playerId: string, at: number): boolean {
  const lockedUntil = state.buzz.lockedUntil[playerId];
  if (lockedUntil !== undefined && lockedUntil > at) return false;
  if (state.active?.spentPlayerIds.includes(playerId)) return false;
  return true;
}

/** Победитель окна сбора: минимальная скорректированная метка среди тех, кто вправе отвечать. */
export function pickWinner(candidates: BuzzCandidate[]): BuzzCandidate | null {
  return candidates.reduce<BuzzCandidate | null>(
    (best, candidate) => (best === null || candidate.atServerTime < best.atServerTime ? candidate : best),
    null,
  );
}
