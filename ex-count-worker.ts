// ex-count-worker.ts: runs the two slow scans of the Export page on their own thread and their own read-only connection, so a count of
// millions of rows never stops the server thread (copy of the two kinds of src/db/count-worker.ts that export used).
// In: { id, kind: 'size' | 'rows', path, arg }. Out: { id, value } or { id, error }.
import { Database } from 'bun:sqlite';
import { measureExportSize, countTableRows } from './ex-count-core.ts';

declare const self: Worker;
const connections = new Map<string, Database>();

self.onmessage = (event: MessageEvent<{ id: number; kind: 'size' | 'rows'; path: string; arg: unknown }>) => {
  const { id, kind, path, arg } = event.data;
  try {
    let db = connections.get(path);
    if (!db) { db = new Database(path, { readonly: true }); db.exec('PRAGMA busy_timeout = 5000'); connections.set(path, db); }
    const get = (query: string) => db!.query(query).get();
    self.postMessage({ id, value: kind === 'size' ? measureExportSize(get, arg as string[]) : countTableRows(get, JSON.parse(String(arg))) });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
