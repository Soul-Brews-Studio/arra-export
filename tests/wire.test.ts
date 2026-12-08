// The plugin as arra really loads it: the real plugin loader and the real app (createApp behind the fetch-layer chain), core's export
// extension off. Same requests as core's own app (status and body), the :param order, the body the host has already parsed (import),
// the 5 s handler limit, and "uninstalled means 404".
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { buildWorld, type World } from './core-app.ts';
import { steady } from './compare.ts';
import { CORE, hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (hasCore) w = await buildWorld('wire'); });
afterAll(() => w?.cleanup());

const text = async (res: Response) => ({ status: res.status, body: steady(await res.text()) });
const pluginModule = (file: string) => import(join(w.plugins, 'export', file));

describe.skipIf(!hasCore)('through the real loader', () => {
  const GETS = ['/api/export/collections', '/api/export/stats', '/api/export/history', '/api/export/app/collections', '/api/export/app?collection=oracle_documents&format=csv',
    '/api/export/documents/supersede_log', '/api/export/progress', '/api/export/progress/nope', '/api/export/nope', '/api/export/nope/download', '/api/export/app/download/nope',
    '/api/export/history/nope/download', '/api/export/oracle-v2/collections', '/api/export/app?collection=nope', '/api/export/app'];
  for (const path of GETS) test(`GET ${path}`, async () => { expect(await text(await w.wired(path))).toEqual(await text(await w.core(path))); });

  test('POST bodies reach the handler parsed (json, and the 422 for a bad one)', async () => {
    for (const [path, body] of [['/api/export/batch', { collections: ['supersede_log'], format: 'csv' }], ['/api/export/batch', { collections: [] }], ['/api/export/test-connection', {}], ['/api/export/app/run', {}]] as const) {
      expect(await text(await w.wired(path, post(body)))).toEqual(await text(await w.core(path, post(body))));
    }
  });
  test('the batch ZIP is the same bytes', async () => {
    const init = post({ collections: ['oracle_documents', 'supersede_log'], format: 'markdown', includeGraph: true });
    const [a, b] = [await w.core('/api/export/batch', init), await w.wired('/api/export/batch', init)];
    expect(Array.from(new Uint8Array(await b.arrayBuffer()))).toEqual(Array.from(new Uint8Array(await a.arrayBuffer())));
    expect(b.headers.get('content-type')).toBe('application/zip');
    expect(b.headers.get('x-export-collections')).toBe('oracle_documents,supersede_log');
  });
  test('malformed JSON is the host\'s 400, as in core', async () => {
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' };
    expect((await w.wired('/api/export/batch', init)).status).toBe((await w.core('/api/export/batch', init)).status);
  });
  test('GET /api/export/stats and /progress are not swallowed by /:id', async () => {
    expect(((await (await w.wired('/api/export/stats')).json()) as any).data.collections).toBeGreaterThan(20);
    expect((await w.wired('/api/export/progress')).status).toBe(400);
    expect(((await (await w.wired('/api/export/nope')).json()) as any).error).toBe('Export job not found');
  });
  test('with the plugin not installed the routes are 404 (core\'s extension off too)', async () => {
    for (const path of ['/api/export/stats', '/api/export/collections', '/api/export/history']) expect((await w.none(path)).status).toBe(404);
  });
});

describe.skipIf(!hasCore)('POST /api/export/import through the loader (host.vector, and the host parses the body first)', () => {
  const rows = [{ id: 'r1', document: 'hello', metadata: { a: 1 } }, { id: 'r2', document: 'world' }];
  const text = (body: string) => ({ method: 'POST', headers: { 'content-type': 'text/plain' }, body });
  let backend: { setHostVectorBackend(b: unknown): void };
  const added: unknown[][] = [];
  const models = { 'bge-m3': { collection: 'oracle_knowledge_bge_m3', model: 'bge-m3', adapter: 'lancedb' } };
  const store = (fail?: string) => async () => ({ query: async () => ({}), addDocuments: async (d: unknown[]) => { if (fail) throw new Error(fail); added.push(d); } });
  beforeAll(async () => { backend = await import(join(CORE, 'src/plugins/sdk/vector.ts')); });
  afterAll(() => backend?.setHostVectorBackend(null));

  test('json, text, jsonl and multipart bodies all reach the store core lends (host.write vector)', async () => {
    backend.setHostVectorBackend({ models: () => models, store: store(), embedder: () => ({ embed: async () => [] }) });
    const form = new FormData(); form.set('file', new File([JSON.stringify(rows)], 'rows.json', { type: 'application/json' })); form.set('collection', 'bge-m3');
    const sent = [
      { init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) } },
      { init: text(JSON.stringify(rows)) },
      { init: text(rows.map((r) => JSON.stringify(r)).join('\n')), format: 'jsonl' },
      { init: { method: 'POST', body: form } },
    ];
    for (const { init, format } of sent as Array<{ init: RequestInit; format?: string }>) {
      const res = await w.wired(`/api/export/import?format=${format ?? 'json'}`, init);
      const body = await res.json() as any;
      expect([res.status, body.imported, body.skipped, body.collection]).toEqual([200, 2, 0, 'bge-m3']);
    }
    expect(added.length).toBe(4);
    expect((added[0] as any[]).map((d) => d.id)).toEqual(['r1', 'r2']);
  });
  test('an unknown collection is 404, a bad payload 400 as in core, a store that fails 500 with its message', async () => {
    backend.setHostVectorBackend({ models: () => models, store: store('store down'), embedder: () => ({ embed: async () => [] }) });
    expect((await w.wired('/api/export/import?collection=nope', text(JSON.stringify(rows)))).status).toBe(404);
    const bad = await w.wired('/api/export/import', text('not rows'));
    expect(bad.status).toBe((await w.core('/api/export/import', text('not rows'))).status);
    expect(await (await w.wired('/api/export/import', text(JSON.stringify(rows)))).json()).toMatchObject({ error: 'Export import failed', message: 'store down' });
  });
  test('a raw body with a content type the host has no parser for (application/x-ndjson) reaches the handler as bytes (rawBody: true, SDK 0.2.3): core 200, plugin 200, the same rows in the store', async () => {
    backend.setHostVectorBackend({ models: () => models, store: store(), embedder: () => ({ embed: async () => [] }) });
    const before = added.length;
    const raw = { method: 'POST', headers: { 'content-type': 'application/x-ndjson' }, body: rows.map((r) => JSON.stringify(r)).join('\n') };
    const [a, b] = [await w.core('/api/export/import?format=jsonl', raw), await w.wired('/api/export/import?format=jsonl', raw)];
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await b.json()).toMatchObject({ success: true, collection: 'bge-m3', format: 'jsonl', imported: 2, skipped: 0 });
    expect((added[before] as any[]).map((d) => d.id)).toEqual(['r1', 'r2']);
    // bytes that are not text survive too: UTF-8 in a document, and `+`, `%` and `&` a form decoder would change
    const odd = { id: 'u1', document: 'a+b %41 & ก' };
    const sent = await w.wired('/api/export/import?format=jsonl', { method: 'POST', headers: { 'content-type': 'application/x-ndjson' }, body: JSON.stringify(odd) });
    expect(sent.status).toBe(200);
    expect((added.at(-1) as any[])[0].document).toBe(odd.document);
  });
});

describe.skipIf(!hasCore)('the 5 s handler limit (here 400 ms)', () => {
  test('a job that takes longer than the limit does not hit it: the route answers 202 at once and the job finishes later', async () => {
    const { createExportJobManager, useExportJobManager } = await pluginModule('ex-jobs.ts');
    useExportJobManager(createExportJobManager({ build: async () => { await Bun.sleep(1200); return { data: 'x', contentType: 'text/plain', extension: 'txt' }; }, outputDir: join(w.tmp, 'slow') }));
    try {
      const f = await w.make([w.plugins], 'export', { timeoutMs: 400 });
      const started = Date.now();
      const made = await f('/api/export', post({ format: 'json' }));
      expect([made.status, Date.now() - started < 400]).toEqual([202, true]);
      const id = ((await made.json()) as any).job.id;
      expect(((await (await f(`/api/export/${id}`)).json()) as any).job.status).toMatch(/queued|running/);
      await Bun.sleep(1500);
      const done = ((await (await f(`/api/export/${id}`)).json()) as any).job;
      expect([done.status, done.sizeBytes]).toEqual(['completed', 1]);
      expect(await (await f(`/api/export/${id}/download`)).text()).toBe('x');
    } finally { useExportJobManager(null); }
  });
});
