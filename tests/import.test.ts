// POST /api/export/import reads its body two ways: from the request itself (core, and a direct call) and from the body the host parsed
// first (the loader). Each way, every shape: json, text, jsonl, markdown, multipart. The store is a fake that records what it was given.
import { beforeEach, describe, expect, test } from 'bun:test';
import { importDocuments } from '../ex-import.ts';
import type { VectorPort } from '../ex-vector.ts';

let added: any[][];
let vector: VectorPort;
const port = (over: Partial<VectorPort> = {}): VectorPort => ({
  models: async () => ({ 'bge-m3': { collection: 'a' }, other: { collection: 'b' } }), store: async (name) => ({ addDocuments: async (d) => { added.push([name, ...d]); } }),
  exportPayload: async () => '', markdownSections: async () => '', formatInfo: async () => undefined, ...over,
});
beforeEach(() => { added = []; vector = port(); });

const rows = [{ id: 'r1', document: 'hello', metadata: { a: 1, b: { c: 2 } } }, { id: 'r2', text: 'world', source_file: 's.md' }, { nothing: true }];
const request = (init: RequestInit, query = '') => new Request(`http://local/api/export/import${query}`, { method: 'POST', ...init });
const answer = async (res: Response) => ({ status: res.status, body: (await res.json()) as any });

describe('from the request', () => {
  test('json text', async () => {
    const { status, body } = await answer(await importDocuments(request({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) }), undefined, vector));
    expect([status, body.imported, body.skipped, body.collection, body.format]).toEqual([200, 2, 1, 'bge-m3', 'json']);
    expect(added[0]!.slice(0, 2)).toEqual(['bge-m3', expect.objectContaining({ id: 'r1', document: 'hello' })]);
  });
  test('jsonl, and a collection from the query', async () => {
    const { body } = await answer(await importDocuments(request({ body: rows.map((r) => JSON.stringify(r)).join('\n') }, '?format=jsonl&collection=other'), undefined, vector));
    expect([body.imported, body.collection, body.format]).toEqual([2, 'other', 'jsonl']);
  });
  test('multipart: the file, its format and its collection', async () => {
    const form = new FormData();
    form.set('file', new File([JSON.stringify(rows)], 'rows.json', { type: 'application/json' }));
    form.set('collection', 'other');
    const { body } = await answer(await importDocuments(request({ body: form }), undefined, vector));
    expect([body.imported, body.collection]).toEqual([2, 'other']);
  });
  test('a host that cannot list its stores says 501 with the reason', async () => {
    vector = port({ models: async () => { throw new Error('no embedding models configured'); } });
    expect(await answer(await importDocuments(request({ body: JSON.stringify(rows) }), undefined, vector))).toMatchObject({ status: 501, body: { error: 'Export import failed', message: 'no embedding models configured' } });
  });
  test('refusals: not rows (400), nothing importable (400), unknown collection (404), a store that fails (500)', async () => {
    expect((await answer(await importDocuments(request({ body: 'not rows' }), undefined, vector))).status).toBe(400);
    expect((await answer(await importDocuments(request({ body: '[{"x":1}]' }), undefined, vector))).body.error).toBe('No importable documents found');
    expect((await answer(await importDocuments(request({ body: '[{"id":"a","document":"x"}]' }, '?collection=nope'), undefined, vector))).status).toBe(404);
    vector = port({ store: async () => ({ addDocuments: async () => { throw new Error('store down'); } }) });
    expect(await answer(await importDocuments(request({ body: JSON.stringify(rows) }), undefined, vector))).toMatchObject({ status: 500, body: { error: 'Export import failed', message: 'store down' } });
  });
  test('more than 500 documents go to the store in chunks of 500', async () => {
    const many = Array.from({ length: 1201 }, (_, i) => ({ id: `d${i}`, document: `doc ${i}` }));
    const { body } = await answer(await importDocuments(request({ body: JSON.stringify(many) }), undefined, vector));
    expect([body.imported, added.map((a) => a.length - 1)]).toEqual([1201, [500, 500, 201]]);
  });
});

const used = async (init: RequestInit, query = '') => { const r = request(init, query); await r.text().catch(() => {}); return r; };
describe('from the bytes the host handed over (rawBody: true)', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  test('any content type: json, plain, ndjson, none; the request itself is not read', async () => {
    for (const type of ['application/json', 'text/plain', 'application/x-ndjson', undefined]) {
      const headers: Record<string, string> = type ? { 'content-type': type } : {};
      const r = await used({ headers }, '?format=jsonl');
      const { body } = await answer(await importDocuments(r, undefined, vector, bytes(rows.map((x) => JSON.stringify(x)).join('\n'))));
      expect([type, body.imported, body.format]).toEqual([type, 2, 'jsonl']);
    }
  });
  test('the bytes are read as UTF-8 and `+`, `%` and `&` are left as they are', async () => {
    await importDocuments(await used({ headers: { 'content-type': 'application/x-ndjson' } }, '?format=jsonl'), undefined, vector, bytes(JSON.stringify({ id: 'u', document: 'a+b %41 & ก' })));
    expect(added[0]![1].document).toBe('a+b %41 & ก');
  });
  test('multipart bytes: the file, its format and its collection', async () => {
    const form = new FormData();
    form.set('file', new File([JSON.stringify(rows)], 'rows.json', { type: 'application/json' }));
    form.set('collection', 'other');
    const sent = new Request('http://local/api/export/import', { method: 'POST', body: form });
    const { body } = await answer(await importDocuments(await used({ headers: { 'content-type': sent.headers.get('content-type')! } }), undefined, vector, new Uint8Array(await sent.arrayBuffer())));
    expect([body.imported, body.collection]).toEqual([2, 'other']);
  });
  test('empty bytes are core\'s 400, not a crash', async () => {
    expect((await answer(await importDocuments(await used({}), undefined, vector, new Uint8Array(0)))).status).toBe(400);
  });
});

describe('from the body the host parsed (the request is used up)', () => {
  test('a parsed json value, a string, and nothing', async () => {
    expect((await answer(await importDocuments(await used({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) }), rows, vector))).body.imported).toBe(2);
    expect((await answer(await importDocuments(await used({ headers: { 'content-type': 'text/plain' }, body: JSON.stringify(rows) }), JSON.stringify(rows), vector))).body.imported).toBe(2);
    expect((await answer(await importDocuments(await used({ body: '' }), undefined, vector))).status).toBe(400);
  });
  test('a parsed multipart body (an object holding a File)', async () => {
    const form = new FormData(); form.set('x', '1');
    const r = await used({ body: form });
    const withType = new Request(r.url, { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' } });
    await withType.text().catch(() => {});
    const parsed = { file: new File([JSON.stringify(rows)], 'rows.json'), collection: 'other', format: 'json' };
    const { body } = await answer(await importDocuments(Object.defineProperty(withType, 'bodyUsed', { value: true }), parsed, vector));
    expect([body.imported, body.collection]).toEqual([2, 'other']);
  });
});
