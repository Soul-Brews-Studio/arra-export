// The plugin as arra really loads it: the real plugin loader and the real app (createApp behind the fetch-layer chain), core's export
// extension off. Same requests as core's own app (status and body), the :param order, the body the host has already parsed (import),
// the 5 s handler limit, and "uninstalled means 404".
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { buildWorld, type World } from './core-app.ts';
import { steady } from './compare.ts';
import { hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (hasCore) w = await buildWorld(); });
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

describe.skipIf(!hasCore)('POST /api/export/import through the loader (the host parses the body first)', () => {
  const rows = [{ id: 'r1', document: 'hello', metadata: { a: 1 } }, { id: 'r2', document: 'world' }];
  test('without a vector port the answer says why (501), after the payload has been read and checked', async () => {
    const res = await w.wired('/api/export/import', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(rows) });
    expect(res.status).toBe(501);
    expect(((await res.json()) as any).message).toContain('vector stores are not reachable');
    const bad = await w.wired('/api/export/import', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'not rows' });
    expect(bad.status).toBe((await w.core('/api/export/import', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'not rows' })).status);
  });
  test('json, text, jsonl and multipart bodies all reach the store', async () => {
    const { setVectorPort } = await pluginModule('ex-vector.ts');
    const added: unknown[][] = [];
    setVectorPort({ models: () => ({ 'bge-m3': {} }), store: () => ({ connect: async () => {}, ensureCollection: async () => {}, addDocuments: async (d: unknown[]) => { added.push(d); } }),
      exportPayload: async () => '', markdownSections: async () => '', formatInfo: () => undefined });
    try {
      const form = new FormData(); form.set('file', new File([JSON.stringify(rows)], 'rows.json', { type: 'application/json' })); form.set('collection', 'bge-m3');
      const sent = [
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) },
        { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(rows) },
        { method: 'POST', headers: { 'content-type': 'text/plain' }, body: rows.map((r) => JSON.stringify(r)).join('\n'), format: 'jsonl' },
        { method: 'POST', body: form },
      ];
      for (const { format, ...init } of sent as Array<RequestInit & { format?: string }>) {
        const res = await w.wired(`/api/export/import?format=${format ?? 'json'}`, init);
        const body = await res.json() as any;
        expect([res.status, body.imported, body.skipped]).toEqual([200, 2, 0]);
      }
      expect(added.length).toBe(4);
      expect((added[0] as any[]).map((d) => d.id)).toEqual(['r1', 'r2']);
      // KNOWN GAP: a raw body with a content type the host has no parser for (application/x-ndjson) arrives empty; core reads it itself
      const raw = { method: 'POST', headers: { 'content-type': 'application/x-ndjson' }, body: rows.map((r) => JSON.stringify(r)).join('\n') };
      expect([(await w.core('/api/export/import?format=jsonl', raw)).status, (await w.wired('/api/export/import?format=jsonl', raw)).status]).toEqual([200, 400]);
      expect((await w.wired('/api/export/import?collection=nope', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(rows) })).status).toBe(404);
    } finally { setVectorPort(null); }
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
