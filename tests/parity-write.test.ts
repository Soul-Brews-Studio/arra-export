// The routes that write (jobs, history, the Export page's run) against core's own: the same steps on both sides, ids and clocks masked,
// every answer and every downloaded byte equal. Needs arra's checkout: ARRA_CORE=<path>, default ../arra-oracle-v3.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { buildWorld, type World } from './core-app.ts';
import { hasCore, post, type Fetch } from './helpers.ts';
import { both } from './compare.ts';
import { MODELS, useVector } from './host.ts';
import { bothRuns, idOf, mockOracleV2, settle, step, viaPlugin, type Step } from './flow.ts';

let w: World;
let v2: ReturnType<typeof mockOracleV2>;
beforeAll(async () => { if (!hasCore) return; w = await buildWorld('parity-write'); v2 = mockOracleV2(); });
afterAll(() => { v2?.stop(); w?.cleanup(); });

/** Run `flow` on core, then on the plugin; the two transcripts must be equal. */
async function same(flow: (f: Fetch) => Promise<Step[]>): Promise<Step[]> {
  const [a, b] = await bothRuns(w.core, flow);
  expect(b).toEqual(a);
  return b;
}

// A vector job goes through core's own /api/vector/export over HTTP (the default vector port): same bytes for a real collection.
const JOBS = [{}, { format: 'json', source: 'vault' }, { source: 'vault', format: 'csv' }, { format: 'json', source: 'vector' }, { format: 'csv', collection: 'bge-m3' },
  { format: 'jsonl' }, { format: 'v2', source: 'vector' }];

describe.skipIf(!hasCore)('jobs: POST /api/export, status, download, progress', () => {
  for (const body of JOBS) test(`create ${JSON.stringify(body)}`, async () => {
    const steps = await same(async (f) => {
      const out: Step[] = [];
      const made = await step(f, 'create', '/api/export', post(body)); out.push(made.res);
      if (made.json && idOf(made.json)) {
        const id = idOf(made.json);
        await settle(f, id);
        const done = await step(f, 'get', `/api/export/${id}`); out.push(done.res);
        out.push((await step(f, 'download', `/api/export/${id}/download`)).res);
        out.push((await step(f, 'progress path', `/api/export/progress/${id}`)).res);
        out.push((await step(f, 'progress query', `/api/export/progress?jobId=${id}`)).res);
        out.push((await step(f, 'progress id', `/api/export/progress?id=${id}`)).res);
      }
      return out;
    });
    expect(steps[0]!.status).toBe(202);
  });
  for (const body of [{ format: 'x' }, { format: 'nope', source: 'vector' }, { source: 5 }, { collection: '' }, { collection: 5 }, [1]] as unknown[]) {
    test(`create refused or odd: ${JSON.stringify(body)}`, async () => { await same(async (f) => [(await step(f, 'create', '/api/export', post(body))).res]); });
  }
  test('KNOWN DIFFERENCE: an unknown vector collection. Core builds the job from getVectorStoreByModel (any name gives []); the plugin goes through /api/vector/export, which refuses the name', async () => {
    const run = async (f: Fetch) => { const made = await step(f, 'c', '/api/export', post({ format: 'json', source: 'vector', collection: 'x' })); await settle(f, idOf(made.json)); return (await step(f, 'g', `/api/export/${idOf(made.json)}`)).json.job; };
    expect((await run(w.core)).status).toBe('completed');
    expect(await run(viaPlugin)).toMatchObject({ status: 'failed', error: 'Unknown vector collection: x' });
  });
  test('GET /api/export/stats is not swallowed by :id', async () => { await same(async (f) => [(await step(f, 'stats', '/api/export/stats')).res]); });
});

describe.skipIf(!hasCore)('history: POST /api/export/run, list, download, the Oracle v2 artifact', () => {
  const bodies = (url: string): Array<Record<string, unknown>> => [
    { collection: 'c', format: 'json' }, { collection: '  c ', format: ' csv ', status: ' failed ' }, { collection: ' ', format: 'json' }, { collection: 'c', format: 'json', status: ' ' },
    { collection: 'notes', format: 'json', oracleV2Url: url }, { collection: 'notes', format: 'csv', baseUrl: url }, { collection: 'notes', format: 'markdown', oracleV2Url: url },
    { collection: 'notes', format: 'xml', oracleV2Url: url }, { collection: 'missing', format: 'json', oracleV2Url: url }, { collection: 'notes', format: 'json', oracleV2Url: 'http://localhost:9' },
    { collection: 'empty', format: 'json', oracleV2Url: url },
  ];
  const names = ['plain', 'padded', 'blank collection', 'blank status', 'v2 json', 'v2 csv via baseUrl', 'v2 markdown', 'v2 bad format', 'v2 missing collection', 'v2 unreachable', 'v2 empty'];
  names.forEach((name, i) => test(name, async () => {
    await same(async (f) => {
      const out: Step[] = [];
      const made = await step(f, 'run', '/api/export/run', post(bodies(v2.url)[i]!)); out.push(made.res);
      const id = idOf(made.json);
      if (id) { out.push((await step(f, 'download', `/api/export/history/${id}/download`)).res); out.push((await step(f, 'progress', `/api/export/progress/${id}`)).res); }
      return out;
    });
  }));
  test('the history list shows the newest 50, newest first, the same rows', async () => {
    await same(async (f) => [(await step(f, 'list', '/api/export/history')).res].map((s) => ({ ...s, body: s.body.replace(/"id":"<uuid>"/g, '"id":"<uuid>"') })));
  });
  test('history download of an unknown id', async () => { await same(async (f) => [(await step(f, 'dl', '/api/export/history/nope/download')).res]); });
  test('oracle-v2 collections: ok, unreachable, missing', async () => {
    await same(async (f) => [
      (await step(f, 'ok', `/api/export/oracle-v2/collections?baseUrl=${encodeURIComponent(v2.url)}`)).res,
      (await step(f, 'alias', `/api/export/oracle-v2/collections?oracleV2Url=${encodeURIComponent(v2.url)}`)).res,
      (await step(f, 'down', '/api/export/oracle-v2/collections?baseUrl=http://localhost:9')).res,
    ]);
  });
});

describe.skipIf(!hasCore)('the Export page: POST /api/export/app/run and its download', () => {
  const cases: Array<Record<string, unknown>> = [
    { collection: 'oracle_documents' }, { collection: 'oracle_documents', format: 'csv' }, { collection: 'oracle_documents', format: 'markdown' }, { collection: 'oracle_documents', format: 'jsonl' },
    { collection: 'supersede_log', includeGraph: true }, { collection: 'supersede_log', format: 'csv', includeGraph: true }, { collection: 'supersede_log', format: 'markdown', includeGraph: true },
    { collection: 'supersede_log', format: 'jsonl', includeGraph: true }, { collection: 'relationships' }, { collection: 'relationships', format: 'csv' },
    { collection: 'oracle_documents', includeGraph: true }, { collection: 'oracle_documents', format: 'csv', includeGraph: true }, { collection: 'forum_messages' }, { collection: 'nope' }, { collection: 'oracle_documents', format: 'xml' }, {}, { collection: 5 }, { collection: 'oracle_documents', includeGraph: 'x' },
  ];
  cases.forEach((body, i) => test(`run ${i}: ${JSON.stringify(body)}`, async () => {
    await same(async (f) => {
      const out: Step[] = [];
      const made = await step(f, 'run', '/api/export/app/run', post(body)); out.push(made.res);
      const id = made.json?.jobId;
      if (id) { out.push((await step(f, 'download', `/api/export/app/download/${id}`)).res); out.push((await step(f, 'progress', `/api/export/progress/${id}`)).res); }
      return out;
    });
  }));
});

describe.skipIf(!hasCore)('POST /api/export/import: the answers that do not reach a vector store', () => {
  const rows = JSON.stringify([{ id: 'r1', document: 'hello' }]);
  const cases: Array<[string, string, string, Record<string, string>?]> = [
    ['not rows', '/api/export/import', 'not rows'], ['empty list', '/api/export/import', '[]'], ['rows without a document', '/api/export/import', '[{"x":1}]'],
    ['unknown collection', '/api/export/import?collection=nope', rows], ['bad format', '/api/export/import?format=xml', rows], ['empty body', '/api/export/import', ''],
    ['jsonl with a bad line', '/api/export/import?format=jsonl', '{"id":"a","document":"x"}\nnope'],
  ];
  test.each(cases)('%s', async (_name, path, body) => {
    useVector({ models: async () => MODELS, connect: async () => { throw new Error('no row reaches a store'); } });
    try { await both(w.core, path, { method: 'POST', headers: { 'content-type': 'text/plain' }, body }); }
    finally { useVector(null); }
  });
});
