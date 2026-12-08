// Arra's real app in-process (src/server.ts createApp: the whole middleware chain, no port), on a temp data dir with a small seeded
// database. Only for the tests that need core (ARRA_CORE=<path>); every import is dynamic so a missing core only skips them.
//   core:   core's own export routes: the live app while the checkout still has src/routes/export (export extension on), else what that
//           app answered, replayed from tests/golden/answers.json (RECORD_GOLDEN=1 against a checkout that has the routes writes it)
//   wired:  the app with core's export extension off and THIS plugin loaded by arra's real plugin loader
import { Database } from 'bun:sqlite';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TABLES, useTables } from '../ex-tables.ts';
import { Golden, RECORD } from './golden.ts';
import { closeHandles } from './host.ts';
import { CORE, coreHasExport, root, type Fetch } from './helpers.ts';

const SKIP = new Set(['.git', 'node_modules', 'tests', 'scripts']);
export type Made = (dirs: string[], off: string, loader?: Record<string, unknown>) => Promise<Fetch>;
export type World = { core: Fetch & { replay?: true }; wired: Fetch; none: Fetch; make: Made; plugins: string; coreUrl: string; tmp: string; dbPath: string; sqlite: Database; cleanup: () => void };

/** The table list core had when its answers were recorded: schema moves (forum, schedule left core's after the recording) must not change them. */
const GOLDEN_TABLES = join(import.meta.dir, 'golden', 'tables.json');

/** A copy of this plugin (its shipped files only) in `dir/export`: what `maw plugin install` leaves behind. `tables`: another ex-tables.json. */
export function installCopy(dir: string, tables?: string): void {
  const to = join(dir, 'export');
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(root)) if (!SKIP.has(f)) cpSync(join(root, f), join(to, f), { recursive: true });
  if (tables) writeFileSync(join(to, 'ex-tables.json'), tables);
}

/** Rows that make every collection answer something: documents with a supersede link, a trace chain, a forum thread. */
export function seed(sqlite: Database): void {
  const now = 1_800_000_000;
  sqlite.run(`INSERT INTO oracle_documents (id, type, source_file, concepts, created_at, updated_at, indexed_at, project) VALUES
    ('d1', 'learning', 'ψ/memory/learnings/a.md', '["alpha","beta"]', ${now}000, ${now}000, ${now}000, 'github.com/x/y'),
    ('d2', 'retro', 'ψ/memory/retrospectives/b.md', '[]', ${now}000, ${now}000, ${now}000, NULL)`);
  sqlite.run(`INSERT INTO supersede_log (old_path, new_path, reason, superseded_at, superseded_by, project) VALUES ('a.md', 'b.md', 'newer', ${now}000, 'tester', 'p')`);
  sqlite.run(`INSERT INTO forum_threads (title, created_at, updated_at) VALUES ('t1', ${now}000, ${now}000)`);
}

/**
 * `realTables`: keep the plugin's own table list even when core's answers are replayed (the drift test compares it with the checkout).
 * Otherwise a replay runs on the table list of the recording, here and in the copy the real loader installs.
 */
export async function buildWorld(world: string, opts: { realTables?: boolean } = {}): Promise<World> {
  const replayTables = !coreHasExport && !opts.realTables ? readFileSync(GOLDEN_TABLES, 'utf8') : undefined;
  if (replayTables) useTables(JSON.parse(replayTables));
  else if (RECORD && !opts.realTables) writeFileSync(GOLDEN_TABLES, `[\n${TABLES.map((t) => JSON.stringify(t)).join(',\n')}\n]\n`);
  const tmp = mkdtempSync(join(tmpdir(), 'arra-export-wire-'));
  const dbPath = join(tmp, 'oracle.db');
  Object.assign(process.env, { ORACLE_DATA_DIR: tmp, ORACLE_DB_PATH: dbPath, ORACLE_COUNT_WORKER: '0' });
  delete process.env.ARRA_API_TOKEN; delete process.env.ARRA_API_KEY;
  await import(join(CORE, 'src/db/sqlite-runtime.ts'));
  const dbMod = await import(join(CORE, 'src/db/index.ts'));
  dbMod.resetDefaultDatabaseForTests(dbPath);
  const [{ createApp }, { loadUnifiedPlugins }, ext, { createExtensionRegistry }, { wrapFetchChain }] = await Promise.all([
    import(join(CORE, 'src/server.ts')), import(join(CORE, 'src/plugins/unified-loader.ts')),
    import(join(CORE, 'src/extensions/index.ts')), import(join(CORE, 'src/extensions/registry.ts')), import(join(CORE, 'src/middleware/chain.ts')),
  ]);
  const sqlite = new Database(dbPath);
  sqlite.exec('PRAGMA busy_timeout = 5000');
  seed(sqlite);
  const handlers = new Map<string, (request: Request) => Promise<Response>>();
  const make = async (dirs: string[], off: string, name: string, loader: Record<string, unknown> = {}): Promise<Fetch> => {
    ext.setExtensionsForTests(createExtensionRegistry(ext.BUILTIN_EXTENSIONS, off ? { ORACLE_DISABLE_EXTENSION: off } : {}, { warn() {} }));
    const runtime = await loadUnifiedPlugins({ dirs, warn() {}, db: { sqlite, migrate: true }, ...loader });   // the plugin adopts export_jobs: host.db may then write it
    await runtime.init();
    const app = createApp({ unifiedPlugins: runtime, dataDir: tmp, vectorUrl: '' });
    // What the server runs: the fetch-layer chain (timeout, dedup, /api/v1 rewrite, tenant, db context) around app.fetch.
    const serve = wrapFetchChain((request: Request) => app.fetch(request));
    handlers.set(name, async (request) => serve(request));
    return (path, init) => serve(new Request(new URL(path.replace(/^\/api\/(?!v1\/)/, '/api/v1/'), 'http://local').toString(), init));
  };
  const plugins = join(tmp, 'plugins'); installCopy(plugins, replayTables);
  const golden = new Golden(world);
  const live = await make([], '', 'core');
  if (RECORD && !coreHasExport) throw new Error('RECORD_GOLDEN=1 needs an arra checkout that still has src/routes/export');
  const core = coreHasExport ? (RECORD ? golden.record(live) : live) : golden.replay();
  const wired = await make([plugins], 'export', 'wired');
  const none = await make([], 'export', 'none');
  // another app on demand: the same world, any plugin folders, any loader options (a short handler timeout, say)
  const again: Made = (dirs, off, loader) => make(dirs, off, 'extra', loader);
  // Core's app on a real port: the plugin's default vector port asks core's own /api/vector/export over HTTP (ex-vector.ts).
  const server = Bun.serve({ port: 0, hostname: 'localhost', fetch: (request) => handlers.get('core')!(request) });
  const coreUrl = `http://localhost:${server.port}`;
  process.env.ORACLE_HTTP_URL = coreUrl;
  return { core, wired, none, make: again, plugins, coreUrl, tmp, dbPath, sqlite, cleanup: () => { golden.save(); closeHandles(); server.stop(true); delete process.env.ORACLE_HTTP_URL; ext.setExtensionsForTests(null); sqlite.close(); rmSync(tmp, { recursive: true, force: true }); } };
}
