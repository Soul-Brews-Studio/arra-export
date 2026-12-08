// ex-count.ts: the count worker's server side and its cache rule (copy of the parts of src/db/background-count.ts and
// src/db/cached-inventory.ts the export routes used): known and fresh: return it; known and stale: return it and recount once on the
// worker; never counted: wait for the worker. ORACLE_COUNT_WORKER=0 or an in-memory database counts on the calling thread.
import { existsSync } from 'node:fs';
import type { Sql } from './ex-db.ts';
import { countTableRows, measureExportSize, type ExportSize } from './ex-count-core.ts';

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
type Entry = { at: number; value?: unknown; next?: Promise<unknown> };
const cache = new Map<string, Entry>();

export function workerAvailable(sqlite: Sql): boolean {
  const path = sqlite.filename;
  return Boolean(path) && path !== ':memory:' && process.env.ORACLE_COUNT_WORKER !== '0' && existsSync(path!);
}

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./ex-count-worker.ts', import.meta.url).href);
  worker.unref();
  worker.onmessage = (event: MessageEvent<{ id: number; value?: unknown; error?: string }>) => {
    const pending = waiting.get(event.data.id);
    waiting.delete(event.data.id);
    if (event.data.error === undefined) pending?.resolve(event.data.value);
    else pending?.reject(new Error(event.data.error));
  };
  return worker;
}

function onWorker<T>(kind: 'size' | 'rows', sqlite: Sql, arg: unknown): Promise<T> {
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
    ensureWorker().postMessage({ id, kind, path: sqlite.filename, arg });
  });
}

function cachedOnWorker<T>(kind: 'size' | 'rows', sqlite: Sql, arg: unknown, ttlMs: number): Promise<T> {
  const key = `${sqlite.filename}|${kind}|${typeof arg === 'string' ? arg : JSON.stringify(arg)}`;
  let entry = cache.get(key);
  if (!entry) cache.set(key, (entry = { at: -Infinity }));
  const e = entry;
  if (Date.now() - e.at >= ttlMs && !e.next) {
    e.next = onWorker<T>(kind, sqlite, arg)
      .then((value) => { e.value = value; e.at = Date.now(); return value; })
      .finally(() => { e.next = undefined; });
    if (e.value !== undefined) e.next.catch(() => {});   // a failed recount keeps the old value
  }
  return e.value !== undefined ? Promise.resolve(e.value as T) : (e.next as Promise<T>);
}

/** Rows per table for GET /api/export/app/collections: [name, query][] counted off-thread, kept 5 minutes. */
export function tableRowCounts(sqlite: Sql, queries: Array<[string, string]>): Promise<Record<string, number>> {
  if (!workerAvailable(sqlite)) return Promise.resolve(countTableRows((query) => sqlite.query(query).get(), queries));
  return cachedOnWorker<Record<string, number>>('rows', sqlite, JSON.stringify(queries), 5 * 60_000);
}

/** Rows and JSON bytes over every table for GET /api/export/stats, kept 10 minutes. */
export function exportSizeOf(sqlite: Sql, queries: string[]): Promise<ExportSize> {
  if (!workerAvailable(sqlite)) return Promise.resolve(measureExportSize((query) => sqlite.query(query).get(), queries));
  return cachedOnWorker<ExportSize>('size', sqlite, queries, 10 * 60_000);
}

/** Tests: forget every kept count. */
export const resetCounts = (): void => { cache.clear(); };
