// A database for the tests that do not need arra: every table of ex-tables.json created from its column list (loose types), in a temp
// folder that is also ORACLE_DATA_DIR, with ORACLE_DB_PATH pointing at it.
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDbs } from '../ex-db.ts';
import { resetCounts } from '../ex-count.ts';
import { TABLES } from '../ex-tables.ts';

const KEYS = ['ORACLE_DATA_DIR', 'ORACLE_DB_PATH', 'ORACLE_COUNT_WORKER', 'DATABASE_URL'];

export function useTempDb(): { dir: string; db: Database; done: () => void } {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const dir = mkdtempSync(join(tmpdir(), 'arra-export-unit-'));
  const path = join(dir, 'oracle.db');
  Object.assign(process.env, { ORACLE_DATA_DIR: dir, ORACLE_DB_PATH: path });
  delete process.env.DATABASE_URL;
  closeDbs(); resetCounts();
  const db = new Database(path);
  db.exec('PRAGMA busy_timeout = 5000');
  for (const table of TABLES) {
    const columns = table.columns.map(([, name, type]) => `"${name}" ${type === 'text' || type === 'json' ? 'TEXT' : type === 'real' ? 'REAL' : 'INTEGER'}`).join(', ');
    db.exec(`CREATE TABLE "${table.name}" (${columns})`);
  }
  db.exec('CREATE TABLE IF NOT EXISTS export_jobs_check (x)');
  return { dir, db, done: () => { closeDbs(); db.close(); for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } rmSync(dir, { recursive: true, force: true }); } };
}
