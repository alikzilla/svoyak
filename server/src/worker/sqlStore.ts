import type { DocStore, Table } from '../library/store.js';

/** Хранилище документов на SQLite внутри Durable Object. Один документ —
 *  одна строка с JSON: так паки, игры и итоги не требуют своей схемы. */
export class SqlDocStore implements DocStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS docs (
      tbl TEXT NOT NULL,
      id TEXT NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (tbl, id)
    )`);
  }

  get<T>(table: Table, id: string): T | null {
    const row = this.sql.exec<{ json: string }>('SELECT json FROM docs WHERE tbl = ? AND id = ?', table, id).toArray()[0];
    return row ? (JSON.parse(row.json) as T) : null;
  }

  put(table: Table, id: string, value: unknown): void {
    this.sql.exec(
      'INSERT INTO docs (tbl, id, json) VALUES (?, ?, ?) ON CONFLICT (tbl, id) DO UPDATE SET json = excluded.json',
      table,
      id,
      JSON.stringify(value),
    );
  }

  delete(table: Table, id: string): void {
    this.sql.exec('DELETE FROM docs WHERE tbl = ? AND id = ?', table, id);
  }

  list<T>(table: Table): T[] {
    return this.sql
      .exec<{ json: string }>('SELECT json FROM docs WHERE tbl = ?', table)
      .toArray()
      .map((row) => JSON.parse(row.json) as T);
  }
}
