// ex-db.ts: where the plugin's database is. One small seam: when the host hands handlers a db handle (#3133, `ctx.host.db`) this
// is the only file that changes. Paths follow core's src/config.ts, read at call time (core reads them once at import).
import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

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

/** ORACLE_DATA_DIR, else ~/.arra-oracle-v2. */
export function dataDir(env: Env = process.env): string {
  return text(env, 'ORACLE_DATA_DIR') || join(text(env, 'HOME') || text(env, 'USERPROFILE') || homedir(), '.arra-oracle-v2');
}

/** ORACLE_DB_PATH, else DATABASE_URL, else <data dir>/oracle.db. */
export function dbPath(env: Env = process.env): string {
  return text(env, 'ORACLE_DB_PATH') || fromDatabaseUrl(text(env, 'DATABASE_URL')) || join(dataDir(env), 'oracle.db');
}

const handles = new Map<string, Database>();

/** Core's wording (src/storage/drizzle-sqlite.ts) for a read-only open of a file that is not there. */
function assertThere(path: string): void {
  if (path !== ':memory:' && !existsSync(path)) throw new Error(`Readonly sqlite database does not exist: ${path}`);
}

/** The shared handle on the default database, opened on first use. Read-only unless `write` (only export_jobs is written). */
export function openDb(write = false, path = dbPath()): Database {
  const key = `${write ? 'rw' : 'ro'}:${path}`;
  let handle = handles.get(key);
  if (!handle) {
    if (!write) assertThere(path);
    handle = write ? new Database(path) : new Database(path, { readonly: true });
    handle.exec('PRAGMA busy_timeout = 5000');
    handles.set(key, handle);
  }
  return handle;
}

/** A private handle for one call (test-connection opens a path from the request body); the caller closes it. */
export function openOnce(path: string): Database {
  assertThere(path);
  const handle = new Database(path, { readonly: true });
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
}

/** Tests: forget and close every shared handle (the next call reopens from the env). */
export function closeDbs(): void {
  for (const handle of handles.values()) { try { handle.close(); } catch { /* already closed */ } }
  handles.clear();
}
