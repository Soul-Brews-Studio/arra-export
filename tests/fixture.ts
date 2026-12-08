// A database for the tests that do not need arra: every table of ex-tables.json created from its column list (loose types), in a temp
// folder that is also ORACLE_DATA_DIR, with ORACLE_DB_PATH pointing at it.
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetCounts } from '../ex-count.ts';
import type { Env } from '../ex-host.ts';
import type { VectorPort } from '../ex-vector.ts';
import { closeHandles, hostDb } from './host.ts';
import { TABLES } from '../ex-tables.ts';

const KEYS = ['ORACLE_DATA_DIR', 'ORACLE_DB_PATH', 'ORACLE_COUNT_WORKER', 'DATABASE_URL'];

/** A vector port that has nothing: a test that needs a store brings its own. */
export const noVector: VectorPort = {
  models: async () => ({}), store: async () => { throw new Error('no store'); },
  exportPayload: async () => { throw new Error('no dump'); }, markdownSections: async () => '', formatInfo: async () => undefined,
};

export function useTempDb(): { dir: string; db: Database; env: (vector?: Partial<VectorPort>) => Env; done: () => void } {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const dir = mkdtempSync(join(tmpdir(), 'arra-export-unit-'));
  const path = join(dir, 'oracle.db');
  Object.assign(process.env, { ORACLE_DATA_DIR: dir, ORACLE_DB_PATH: path });
  delete process.env.DATABASE_URL;
  closeHandles(); resetCounts();
  const db = new Database(path);
  db.exec('PRAGMA busy_timeout = 5000');
  for (const table of TABLES) {
    const columns = table.columns.map(([, name, type]) => `"${name}" ${type === 'text' || type === 'json' ? 'TEXT' : type === 'real' ? 'REAL' : 'INTEGER'}`).join(', ');
    db.exec(`CREATE TABLE "${table.name}" (${columns})`);
  }
  db.exec('CREATE TABLE IF NOT EXISTS export_jobs_check (x)');
  return { dir, db, env: (vector: Partial<VectorPort> = {}): Env => ({ sql: db as unknown as Env['sql'], db: hostDb(db), vector: { ...noVector, ...vector } }), done: () => { closeHandles(); db.close(); for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } rmSync(dir, { recursive: true, force: true }); } };
}
