/** Сколько цифр в коде комнаты. Шесть: надиктовать ещё легко, а угадать чужую
 *  комнату перебором уже нет — вариантов девятьсот тысяч, а не девять. */
export const ROOM_CODE_DIGITS = 6;

/** Случайный код комнаты без ведущего нуля. Занят ли он, проверяет вызывающий. */
export function generateRoomCode(): string {
  const min = 10 ** (ROOM_CODE_DIGITS - 1);
  const span = 9 * min;
  const [random] = crypto.getRandomValues(new Uint32Array(1));
  return String(min + ((random ?? 0) % span));
}

export const isRoomCode = (value: string): boolean => new RegExp(`^\\d{${ROOM_CODE_DIGITS}}$`).test(value);
