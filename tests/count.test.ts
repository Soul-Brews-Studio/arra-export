// The count worker: the two slow scans of the Export page run on their own thread, are kept, and equal the in-process count.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { exportSizeOf, resetCounts, tableRowCounts, workerAvailable } from '../ex-count.ts';
import { openDb } from '../ex-db.ts';
import { exportSizeQuery } from '../ex-stats.ts';
import { countQuery, TABLES } from '../ex-tables.ts';
import { useTempDb } from './fixture.ts';

let fx: ReturnType<typeof useTempDb>;
beforeAll(() => {
  fx = useTempDb();
  fx.db.run(`INSERT INTO oracle_documents (id, type, source_file, concepts, created_at, indexed_at, tenant_id) VALUES ('d1', 'a', 'a.md', '[]', 1, 2, 'default'), ('d2', 'a', 'b.md', '[]', 1, 2, 'acme')`);
  fx.db.run(`INSERT INTO forum_threads (title, created_at, updated_at, tenant_id) VALUES ('t', 1, 1, 'acme')`);
});
afterAll(() => fx.done());

const rowQueries = (tenant?: string): Array<[string, string]> => TABLES.map((t) => [t.name, countQuery(t, tenant)]);

describe('count worker', () => {
  test('ORACLE_COUNT_WORKER=0 and an in-memory database count on the calling thread', async () => {
    process.env.ORACLE_COUNT_WORKER = '0';
    expect(workerAvailable(openDb())).toBe(false);
    expect((await tableRowCounts(openDb(), rowQueries())).oracle_documents).toBe(2);
    delete process.env.ORACLE_COUNT_WORKER;
    const { Database } = await import('bun:sqlite');
    expect(workerAvailable(new Database(':memory:'))).toBe(false);
  });

  test('on the worker: the same counts as in-process, per tenant, and a table that is missing counts 0', async () => {
    delete process.env.ORACLE_COUNT_WORKER; resetCounts();
    expect(workerAvailable(openDb())).toBe(true);
    const all = await tableRowCounts(openDb(), rowQueries());
    expect([all.oracle_documents, all.forum_threads, all.activity_log]).toEqual([2, 1, 0]);
    expect(Object.keys(all)).toEqual(TABLES.map((t) => t.name));
    const acme = await tableRowCounts(openDb(), rowQueries('acme'));
    expect([acme.oracle_documents, acme.forum_threads]).toEqual([1, 1]);
    fx.db.run('DROP TABLE consult_log');
    resetCounts();
    expect((await tableRowCounts(openDb(), rowQueries())).consult_log).toBe(0);
  });

  test('rows and bytes over every table: the worker and the calling thread agree; a table that is missing is skipped', async () => {
    const queries = TABLES.map(exportSizeQuery);
    process.env.ORACLE_COUNT_WORKER = '0';
    const here = await exportSizeOf(openDb(), queries);
    delete process.env.ORACLE_COUNT_WORKER; resetCounts();
    const there = await exportSizeOf(openDb(), queries);
    expect(there).toEqual(here);
    expect(there.rows).toBe(3);
    expect(there.bytes).toBeGreaterThan(100);
  });

  test('a known count is answered at once while a stale one is refreshed behind it', async () => {
    resetCounts();
    const first = await tableRowCounts(openDb(), rowQueries());
    fx.db.run(`INSERT INTO forum_threads (title, created_at, updated_at, tenant_id) VALUES ('t2', 1, 1, 'acme')`);
    expect((await tableRowCounts(openDb(), rowQueries())).forum_threads).toBe(first.forum_threads);   // kept 5 minutes
    resetCounts();
    expect((await tableRowCounts(openDb(), rowQueries())).forum_threads).toBe(first.forum_threads! + 1);
  });
});
