/**
 * Один прогон на всех вызывающих. Упавший прогон не запоминаем: иначе одна
 * случайная ошибка (объект перезапустился при выкладке) ломала бы каждый
 * следующий вызов до выселения объекта из памяти.
 */
export function sharedRetry<T>(run: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= run().catch((cause: unknown) => {
      pending = null;
      throw cause;
    });
    return pending;
  };
}
