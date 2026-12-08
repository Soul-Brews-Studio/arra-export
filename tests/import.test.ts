// POST /api/export/import reads its body two ways: from the request itself (core, and a direct call) and from the body the host parsed
// first (the loader). Each way, every shape: json, text, jsonl, markdown, multipart. The store is a fake that records what it was given.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { importDocuments } from '../ex-import.ts';
import { defaultPort, setVectorPort } from '../ex-vector.ts';

let added: any[][];
beforeEach(() => {
  added = [];
  setVectorPort({ ...defaultPort, models: () => ({ 'bge-m3': {}, other: {} }), store: (name) => ({ connect: async () => {}, ensureCollection: async () => {}, addDocuments: async (d) => { added.push([name, ...d]); } }) });
});
afterEach(() => setVectorPort(null));

const rows = [{ id: 'r1', document: 'hello', metadata: { a: 1, b: { c: 2 } } }, { id: 'r2', text: 'world', source_file: 's.md' }, { nothing: true }];
const request = (init: RequestInit, query = '') => new Request(`http://local/api/export/import${query}`, { method: 'POST', ...init });
const answer = async (res: Response) => ({ status: res.status, body: (await res.json()) as any });

describe('from the request', () => {
  test('json text', async () => {
    const { status, body } = await answer(await importDocuments(request({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) }), undefined));
    expect([status, body.imported, body.skipped, body.collection, body.format]).toEqual([200, 2, 1, 'bge-m3', 'json']);
    expect(added[0]!.slice(0, 2)).toEqual(['bge-m3', expect.objectContaining({ id: 'r1', document: 'hello' })]);
  });
  test('jsonl, and a collection from the query', async () => {
    const { body } = await answer(await importDocuments(request({ body: rows.map((r) => JSON.stringify(r)).join('\n') }, '?format=jsonl&collection=other'), undefined));
    expect([body.imported, body.collection, body.format]).toEqual([2, 'other', 'jsonl']);
  });
  test('multipart: the file, its format and its collection', async () => {
    const form = new FormData();
    form.set('file', new File([JSON.stringify(rows)], 'rows.json', { type: 'application/json' }));
    form.set('collection', 'other');
    const { body } = await answer(await importDocuments(request({ body: form }), undefined));
    expect([body.imported, body.collection]).toEqual([2, 'other']);
  });
  test('refusals: not rows (400), nothing importable (400), unknown collection (404), a store that fails (500)', async () => {
    expect((await answer(await importDocuments(request({ body: 'not rows' }), undefined))).status).toBe(400);
    expect((await answer(await importDocuments(request({ body: '[{"x":1}]' }), undefined))).body.error).toBe('No importable documents found');
    expect((await answer(await importDocuments(request({ body: '[{"id":"a","document":"x"}]' }, '?collection=nope'), undefined))).status).toBe(404);
    setVectorPort({ ...defaultPort, models: () => ({ 'bge-m3': {} }), store: () => ({ connect: async () => { throw new Error('store down'); }, ensureCollection: async () => {}, addDocuments: async () => {} }) });
    expect(await answer(await importDocuments(request({ body: JSON.stringify(rows) }), undefined))).toMatchObject({ status: 500, body: { error: 'Export import failed', message: 'store down' } });
  });
  test('more than 500 documents go to the store in chunks of 500', async () => {
    const many = Array.from({ length: 1201 }, (_, i) => ({ id: `d${i}`, document: `doc ${i}` }));
    const { body } = await answer(await importDocuments(request({ body: JSON.stringify(many) }), undefined));
    expect([body.imported, added.map((a) => a.length - 1)]).toEqual([1201, [500, 500, 201]]);
  });
});

describe('from the body the host parsed (the request is used up)', () => {
  const used = async (init: RequestInit, query = '') => { const r = request(init, query); await r.text().catch(() => {}); return r; };
  test('a parsed json value, a string, and nothing', async () => {
    expect((await answer(await importDocuments(await used({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) }), rows))).body.imported).toBe(2);
    expect((await answer(await importDocuments(await used({ headers: { 'content-type': 'text/plain' }, body: JSON.stringify(rows) }), JSON.stringify(rows)))).body.imported).toBe(2);
    expect((await answer(await importDocuments(await used({ body: '' }), undefined))).status).toBe(400);
  });
  test('a parsed multipart body (an object holding a File)', async () => {
    const form = new FormData(); form.set('x', '1');
    const r = await used({ body: form });
    const withType = new Request(r.url, { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' } });
    await withType.text().catch(() => {});
    const parsed = { file: new File([JSON.stringify(rows)], 'rows.json'), collection: 'other', format: 'json' };
    const { body } = await answer(await importDocuments(Object.defineProperty(withType, 'bodyUsed', { value: true }), parsed));
    expect([body.imported, body.collection]).toEqual([2, 'other']);
  });
});
