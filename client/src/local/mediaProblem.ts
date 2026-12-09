/** Что не так с медиа вопроса: ещё летит в облако или не попало в игру совсем. */
export type MediaProblem = "pending" | "missing";

/** Файл, которого в игре нет: сервер подменил его адрес при создании комнаты. */
export const isMissingSrc = (src: string): boolean =>
  src.startsWith("/uploads/missing/");

/**
 * Худшее состояние среди медиа вопроса: «не попало» важнее «загружается».
 * `failed` — адреса табло (`/uploads/<space>/<file>`) файлов, которые не залились.
 */
export function mediaProblem(
  srcs: readonly string[] | undefined,
  pending: ReadonlySet<string>,
  failed: ReadonlySet<string>,
): MediaProblem | null {
  let found: MediaProblem | null = null;
  for (const src of srcs ?? []) {
    if (isMissingSrc(src) || failed.has(src)) return "missing";
    if (pending.has(src)) found = "pending";
  }
  return found;
}
