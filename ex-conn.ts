// ex-conn.ts: POST /api/export/test-connection (copy of src/routes/export/test-connection.ts): open the database (or the file named
// in the body, read-only), list which of arra's tables exist and how many rows each has. It opens whatever path the body names, as
// core does: the route is behind core's token check (#3152) and the file is opened read-only.
import type { Database } from 'bun:sqlite';
import { dbPath as defaultPath, openOnce, type Sql } from './ex-db.ts';
import { quote, tableNames } from './ex-tables.ts';

const existing = (sqlite: Sql): Set<string> => new Set((sqlite.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((row) => row.name));
const countOf = (sqlite: Sql, table: string): number => ((sqlite.query(`SELECT COUNT(*) AS rowCount FROM ${quote(table)}`).get() as { rowCount?: number }).rowCount ?? 0);

function summary(sqlite: Sql, dbPath: string, checkedAt: Date, latencyMs: number) {
  const actual = existing(sqlite);
  const known = tableNames().sort();
  const collections = known.filter((name) => actual.has(name)).map((name) => ({ name, rowCount: countOf(sqlite, name) }));
  return {
    ok: true, status: 'connected', dbPath, checkedAt: checkedAt.toISOString(), latencyMs,
    collectionCount: collections.length, totalRows: collections.reduce((total, item) => total + item.rowCount, 0),
    collections, missingTables: known.filter((name) => !actual.has(name)),
  };
}

function bodyDbPath(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const value = (body as { dbPath?: unknown }).dbPath;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function testConnection(body: unknown, own: Sql) {
  const requested = bodyDbPath(body);
  const dbPath = requested ?? defaultPath();
  const started = performance.now();
  let opened: Database | undefined;
  try {
    opened = requested ? openOnce(dbPath) : undefined;
    return summary((opened as unknown as Sql | undefined) ?? own, dbPath, new Date(), Math.max(0, Math.round(performance.now() - started)));
  } catch (error) {
    return {
      ok: false, status: 'error', dbPath, checkedAt: new Date().toISOString(), latencyMs: Math.max(0, Math.round(performance.now() - started)),
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    opened?.close();
  }
}
