/** Таблицы библиотеки: паки, игры, итоги вечеров. */
export type Table = 'packs' | 'games' | 'results' | 'meta' | 'spaces' | 'users' | 'emails' | 'sessions' | 'google' | 'apple' | 'attempts';

/**
 * Хранилище документов по таблицам. Синхронное: в Cloudflare за ним SQLite
 * внутри Durable Object, а он отвечает без ожидания. В тестах — память.
 */
export interface DocStore {
  get<T>(table: Table, id: string): T | null;
  put(table: Table, id: string, value: unknown): void;
  delete(table: Table, id: string): void;
  list<T>(table: Table): T[];
}

export class MemoryStore implements DocStore {
  private readonly tables = new Map<Table, Map<string, string>>();

  private table(name: Table): Map<string, string> {
    let table = this.tables.get(name);
    if (!table) {
      table = new Map();
      this.tables.set(name, table);
    }
    return table;
  }

  get<T>(table: Table, id: string): T | null {
    const raw = this.table(table).get(id);
    return raw === undefined ? null : (JSON.parse(raw) as T);
  }

  put(table: Table, id: string, value: unknown): void {
    // Через JSON, как и в настоящем хранилище: снаружи не достать живую ссылку.
    this.table(table).set(id, JSON.stringify(value));
  }

  delete(table: Table, id: string): void {
    this.table(table).delete(id);
  }

  list<T>(table: Table): T[] {
    return [...this.table(table).values()].map((raw) => JSON.parse(raw) as T);
  }
}
