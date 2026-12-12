/** Первая минута: 20 повторов раз в 3 с. */
export const FAST_RETRIES = 20;
export const FAST_RETRY_MS = 3000;
/** Дальше — раз в 15 с и без конца: большой ролик может заливаться долго. */
export const SLOW_RETRY_MS = 15000;

/** Через сколько повторить, если уже было `retries` повторов. */
export const retryDelay = (retries: number): number => (retries < FAST_RETRIES ? FAST_RETRY_MS : SLOW_RETRY_MS);

/** Повторяем только файлы временного пространства комнаты: ведущий заливает их
 *  уже во время игры. Пропавший файл облачного пака — обычное битое медиа,
 *  иначе он вечно висел бы «Загружается…». */
export const retriesMedia = (src: string): boolean => /^\/uploads\/tmp-[^/]+\/[^/]+$/.test(src);
