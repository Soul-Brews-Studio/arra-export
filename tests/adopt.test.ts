// The plugin adopts export_jobs through arra's real loader on a database built by core's own migrations: rows and both indexes survive,
// the ledger and the owner row are written, core's drizzle journal is untouched, and a second boot changes nothing. Needs arra's checkout.
import { afterAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CORE, hasCore, root } from './helpers.ts';

const tmp = mkdtempSync(join(tmpdir(), 'arra-export-adopt-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

async function coreDb(path: string) {
  const { Database } = await import('bun:sqlite');
  const { drizzle } = await import(join(CORE, 'node_modules/drizzle-orm/bun-sqlite/index.js'));
  const { migrate } = await import(join(CORE, 'node_modules/drizzle-orm/bun-sqlite/migrator.js'));
  const sqlite = new Database(path);
  sqlite.run('PRAGMA foreign_keys = ON');
  migrate(drizzle(sqlite), { migrationsFolder: join(CORE, 'src/db/migrations') });
  return sqlite;
}
async function boot(sqlite: any, dir: string) {
  const { loadUnifiedPlugins } = await import(join(CORE, 'src/plugins/unified-loader.ts'));
  const runtime = await loadUnifiedPlugins({ dirs: [dir], db: { sqlite, migrate: true }, warn() {} });
  await runtime.init();
  return runtime;
}
const shape = (sqlite: any) => sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE tbl_name = 'export_jobs' ORDER BY name").all();

describe.skipIf(!hasCore)('adopting core\'s export_jobs', () => {
  test('rows and indexes survive; ledger and owner row written; journal untouched; a second boot is a no-op', async () => {
    const dir = mkdtempSync(join(tmp, 'a-'));
    const plugins = join(dir, 'plugins'); cpSync(root, join(plugins, 'export'), { recursive: true, filter: (p) => !/\/(\.git|tests|node_modules)(\/|$)/.test(p) });
    const sqlite = await coreDb(join(dir, 'oracle.db'));
    sqlite.prepare('INSERT INTO export_jobs (id, collection, format, timestamp, status, tenant_id) VALUES (?, ?, ?, ?, ?, ?)').run('job-1', 'oracle_documents', 'json', 1_800_000_000_000, 'completed', 'acme');
    const [journal, rows, ddl] = [sqlite.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all(), sqlite.prepare('SELECT * FROM export_jobs').all(), shape(sqlite)];

    const runtime = await boot(sqlite, plugins);

    expect(runtime.pluginStatuses()).toEqual([{ name: 'export', status: 'ok' }]);
    expect(sqlite.prepare('SELECT * FROM export_jobs').all()).toEqual(rows);
    expect(shape(sqlite)).toEqual(ddl);                                  // the DDL core made, byte for byte: IF NOT EXISTS changed nothing
    expect(sqlite.prepare('SELECT table_name, plugin FROM plugin_tables').all()).toEqual([{ table_name: 'export_jobs', plugin: 'export' }]);
    expect(sqlite.prepare('SELECT count(*) AS n FROM __plugin_export_migrations').get()).toEqual({ n: 1 });
    expect(sqlite.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all()).toEqual(journal);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    const owners = sqlite.prepare('SELECT * FROM plugin_tables').all();
    await boot(sqlite, plugins);
    expect(sqlite.prepare('SELECT count(*) AS n FROM __plugin_export_migrations').get()).toEqual({ n: 1 });
    expect(sqlite.prepare('SELECT * FROM plugin_tables').all()).toEqual(owners);
    expect(sqlite.prepare('SELECT * FROM export_jobs').all()).toEqual(rows);
  });

  test('init says degraded when the table is not there (a database the migration never reached)', async () => {
    const { init } = await import('../ex-init.ts');
    const { closeDbs } = await import('../ex-db.ts');
    const path = join(tmp, 'bare.db');
    const { Database } = await import('bun:sqlite');
    new Database(path).run('CREATE TABLE other (id integer)');
    const saved = process.env.ORACLE_DB_PATH; process.env.ORACLE_DB_PATH = path; closeDbs();
    try { expect(() => init()).toThrow('export_jobs table is missing'); }
    finally { if (saved === undefined) delete process.env.ORACLE_DB_PATH; else process.env.ORACLE_DB_PATH = saved; closeDbs(); }
  });
});
