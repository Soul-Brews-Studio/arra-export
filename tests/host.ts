// A host for calling the plugin's handlers directly (what the loader hands them: `ctx.host`). The database is a bun:sqlite handle on
// ORACLE_DB_PATH (host.db without core's ownership check), the tenant is read from the request's tenant header the way core's fetch layer
// would have set it (valid ids only: a bad or conflicting tenant is core's 400 before any route runs, which tests/wire.test.ts and
// parity-tenant.test.ts check on the real app), the vector store a fake that records what it is given.
import { Database } from 'bun:sqlite';
import type { HostDb, HostVector, HostVectorStore, PluginHost } from '../plugin-sdk.d.ts';

const handles = new Map<string, Database>();
/** One shared handle per database file, opened on first use. */
export function handleOf(path: string): Database {
  let handle = handles.get(path);
  if (!handle) { handle = new Database(path); handle.exec('PRAGMA busy_timeout = 5000'); handles.set(path, handle); }
  return handle;
}
export function closeHandles(): void { for (const handle of handles.values()) { try { handle.close(); } catch { /* closed */ } } handles.clear(); }

export function hostDb(db: Database): HostDb {
  const self: HostDb = {
    all: (sql, params = []) => db.query(sql).all(...(params as any[])) as any[],
    get: (sql, params = []) => (db.query(sql).get(...(params as any[])) ?? null) as any,
    run: (sql, params = []) => db.query(sql).run(...(params as any[])) as any,
    transaction: (fn) => { db.exec('BEGIN'); try { const out = fn(self); db.exec('COMMIT'); return out; } catch (error) { db.exec('ROLLBACK'); throw error; } },
  };
  return self;
}

export const tenantFromHeaders = (headers: Headers): string | undefined => ['x-oracle-tenant', 'x-tenant-id', 'x-org-id'].map((h) => headers.get(h)?.trim()).find(Boolean);

export type VectorDouble = { models: HostVector['models']; connect: HostVector['connect'] };
export const MODELS = { 'bge-m3': { collection: 'oracle_knowledge_bge_m3', model: 'bge-m3', adapter: 'lancedb' } };
let vectorDouble: VectorDouble | null = null;
/** Tests: what host.vector is for the next calls (null: the default, one lancedb model `bge-m3` whose store keeps nothing). */
export function useVector(double: VectorDouble | null): void { vectorDouble = double; }

const none = { ids: [], documents: [], metadatas: [], distances: [] };
const idleStore = (): HostVectorStore => ({ query: async () => none, queryById: async () => none, addDocuments: async () => {}, deleteDocuments: async () => {} });

export function fakeHost(request: Request, db: HostDb = hostDb(handleOf(process.env.ORACLE_DB_PATH!))): PluginHost {
  const tenant = tenantFromHeaders(request.headers);
  const vector: HostVector = {
    models: vectorDouble?.models ?? (async () => MODELS),
    connect: vectorDouble?.connect ?? (async () => idleStore()),
    search: async () => ({ ids: [], documents: [], metadatas: [], distances: [] }),
    embed: async () => [],
  };
  return {
    sdk: { version: '0.2.2', has: () => true },
    plugin: { name: 'export', version: '0.0.0', dir: '', dataDir: '' },
    config: { get: () => ({}) },
    log: { info() {}, warn() {}, error() {} },
    db,
    vector,
    tenant: { id: () => tenant ?? 'default', current: () => tenant, where: () => ({ clause: '', params: [] }), dataPath: (p) => p },
  };
}
