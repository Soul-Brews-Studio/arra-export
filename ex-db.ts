// ex-db.ts: where the plugin's database is. Handlers read and write through `ctx.host.db` (SDK 0.2.2: core's own connection, read-only
// unless plugin.json says host.write ["db"], writes limited to tables the plugin owns); `sqlOf` gives that handle the small
// `query(sql).all/get` shape the rest of the plugin was written against. Only three things still look at the machine: the data
// folder (exports are written beside core's, where the old extension wrote them), the database path (the count worker opens its
// own read-only connection on its own thread), and `openOnce` (test-connection opens the file its body names).
import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HostDb } from './plugin-sdk.d.ts';

/** `db.query(sql).all(...params)` / `.get(...params)`: what a bun:sqlite Database and a host.db handle both give. */
export interface Sql {
  query<T = any, P extends any[] = any[]>(sql: string): { all(...params: P): T[]; get(...params: P): T | null };
  /** Set for a handle on a file: the count worker opens that path itself. */
  filename?: string;
}

/** host.db behind the `Sql` shape. `path` is the file it points at (see dbPath), so the count worker knows which file to open. */
export function sqlOf(db: HostDb, path: string = dbPath()): Sql {
  const statement = (sql: string) => ({ all: (...params: any[]) => db.all(sql, params) as any[], get: (...params: any[]) => db.get(sql, params) as any });
  return { query: statement as Sql['query'], filename: path };
}

type Env = Record<string, string | undefined>;
const text = (env: Env, key: string): string => env[key]?.trim() ?? '';

function fromDatabaseUrl(value: string): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'file:') return decodeURIComponent(url.pathname);
    if (url.protocol === 'sqlite:' || url.protocol === 'sqlite3:') return decodeURIComponent(url.pathname || url.host);
  } catch { return value; }
  return value;
}

/** ORACLE_DATA_DIR, else ~/.arra-oracle-v2: core's data folder (host.plugin.dataDir is a subfolder of it, not the same place). */
export function dataDir(env: Env = process.env): string {
  return text(env, 'ORACLE_DATA_DIR') || join(text(env, 'HOME') || text(env, 'USERPROFILE') || homedir(), '.arra-oracle-v2');
}

/** ORACLE_DB_PATH, else DATABASE_URL, else <data dir>/oracle.db (core's src/config.ts, read at call time). */
export function dbPath(env: Env = process.env): string {
  return text(env, 'ORACLE_DB_PATH') || fromDatabaseUrl(text(env, 'DATABASE_URL')) || join(dataDir(env), 'oracle.db');
}

/** A private read-only handle for one call (test-connection opens a path from the request body); the caller closes it. */
export function openOnce(path: string): Database {
  // Core's wording (src/storage/drizzle-sqlite.ts) for a read-only open of a file that is not there.
  if (path !== ':memory:' && !existsSync(path)) throw new Error(`Readonly sqlite database does not exist: ${path}`);
  const handle = new Database(path, { readonly: true });
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
}
