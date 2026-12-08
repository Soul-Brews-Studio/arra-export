// The read-only routes against core's own, same request in, same answer out (status, content type, disposition, body text).
// Core side: the real app (createApp, the whole middleware chain) while the checkout still has the routes, else its recorded answers
// (tests/golden.ts). Needs arra's checkout either way (its migrations build the database): ARRA_CORE=<path>, default ../arra-oracle-v3.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { buildWorld, type World } from './core-app.ts';
import { both } from './compare.ts';
import { hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (hasCore) w = await buildWorld('parity-read'); });
afterAll(() => w?.cleanup());

const GETS = [
  '/api/export/collections',
  '/api/export/documents/oracle_documents', '/api/export/documents/supersede_log', '/api/export/documents/forum_threads', '/api/export/documents/audit_log', '/api/export/documents/nope',
  '/api/export/app/collections',
  '/api/export/app?collection=oracle_documents', '/api/export/app?collection=oracle_documents&format=csv', '/api/export/app?collection=oracle_documents&format=markdown',
  '/api/export/app?collection=oracle_documents&format=jsonl', '/api/export/app?collection=supersede_log&format=json&includeGraph=true',
  '/api/export/app?collection=supersede_log&format=csv&includeGraph=1', '/api/export/app?collection=supersede_log&format=markdown&includeGraph=true',
  '/api/export/app?collection=supersede_log&format=jsonl&includeGraph=true',
  '/api/export/app?collection=oracle_documents&includeGraph=true', '/api/export/app?collection=oracle_documents&format=csv&includeGraph=true',
  '/api/export/app?collection=oracle_documents&format=markdown&includeGraph=true', '/api/export/app?collection=oracle_documents&format=jsonl&includeGraph=true',
  '/api/export/app?collection=relationships', '/api/export/app?collection=relationships&format=csv', '/api/export/app?collection=relationships&format=jsonl',
  '/api/export/app?collection=forum_messages', '/api/export/app?collection=nope', '/api/export/app?collection=oracle_documents&format=xml', '/api/export/app?collection=oracle_documents&format=',
  '/api/export/app', '/api/export/app?format=csv',
  '/api/export/stats', '/api/export/history', '/api/export/progress', '/api/export/progress?jobId=nope', '/api/export/progress/nope',
  '/api/export/nope', '/api/export/nope/download', '/api/export/app/download/nope', '/api/export/history/nope/download',
  '/api/export/oracle-v2/collections', '/api/export/oracle-v2/collections?baseUrl=', '/api/export/oracle-v2/collections?oracleV2Url=',
];

describe.skipIf(!hasCore)('GET routes answer as core does', () => {
  for (const path of GETS) test(path, async () => { await both(w.core, path); });
  test('a trailing slash', async () => { await both(w.core, '/api/export/collections/'); });
  test('the /api/v1 prefix is the same route', async () => { const a = await w.core('/api/v1/export/collections'); const b = await w.wired('/api/v1/export/collections'); (await a.text()) === (await b.text()) || (() => { throw new Error('v1 differs'); })(); });
});

const BATCH = [
  { collections: ['oracle_documents'], format: 'json' }, { collections: ['oracle_documents', 'supersede_log', 'oracle_documents', '  '], format: 'csv', includeGraph: true },
  { collections: ['supersede_log', 'forum_threads'], format: 'markdown', includeGraph: true }, { collections: ['supersede_log'], format: 'jsonl' },
  { collections: ['audit_log'], format: 'json' }, { collections: ['nope'], format: 'json' }, { collections: ['  '], format: 'json' },
  { collections: [], format: 'json' }, { collections: ['a'], format: 'v2' }, {}, { format: 'json' }, { collections: ['a'] }, { collections: 'a', format: 'json' },
  { collections: [1], format: 'json' }, { collections: ['a'], format: 'json', includeGraph: 'x' },
];

describe.skipIf(!hasCore)('POST /api/export/batch and test-connection answer as core does', () => {
  BATCH.forEach((body, i) => test(`batch ${i}: ${JSON.stringify(body)}`, async () => { await both(w.core, '/api/export/batch', post(body), { binary: true }); }));
  for (const body of [{}, { dbPath: '/nonexistent/x.db' }, { dbPath: '   ' }, { dbPath: 5 }, [1]] as unknown[]) test(`test-connection ${JSON.stringify(body)}`, async () => { await both(w.core, '/api/export/test-connection', post(body)); });
  test('test-connection with another database file', async () => { await both(w.core, '/api/export/test-connection', post({ dbPath: w.dbPath })); });
});

describe.skipIf(!hasCore)('a graph with nothing in it (no supersede or trace rows)', () => {
  test('includeGraph on an empty graph leaves the content as it was, in all four formats', async () => {
    const kept = w.sqlite.query('SELECT * FROM supersede_log').all() as Array<Record<string, unknown>>;
    w.sqlite.run('DELETE FROM supersede_log');
    try {
      for (const format of ['json', 'csv', 'markdown', 'jsonl']) {
        const { plugin } = await both(w.core, `/api/export/app?collection=oracle_documents&format=${format}&includeGraph=true`);
        expect(plugin.text).not.toContain('relationship');
      }
      await both(w.core, '/api/export/app?collection=relationships');
      await both(w.core, '/api/export/app?collection=relationships&format=csv');
    } finally {
      for (const row of kept) w.sqlite.query(`INSERT INTO supersede_log (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...(Object.values(row) as any[]));
    }
  });
});
