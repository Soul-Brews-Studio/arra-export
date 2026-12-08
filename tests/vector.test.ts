// ex-vector.ts: the stores are host.vector's (models, connect); a collection dump is core's own /api/vector/export asked over HTTP with the
// caller's credentials (a host store has no listing); a refusal is thrown with core's words; the markdown job is the sections of core's
// buildAllVectorMarkdownPayload put together from models() and one dump each.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { PluginHost } from '../plugin-sdk.d.ts';
import { coreBase, vectorOf } from '../ex-vector.ts';

let server: ReturnType<typeof Bun.serve>;
const seen: Array<{ url: string; auth: string | null; key: string | null; cookie: string | null }> = [];
beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: 'localhost', fetch(request) {
    const url = new URL(request.url);
    seen.push({ url: url.pathname + url.search, auth: request.headers.get('authorization'), key: request.headers.get('x-api-key'), cookie: request.headers.get('cookie') });
    if (url.pathname === '/api/vector/export/formats') return Response.json({ success: true, formats: [{ format: 'parquet', label: 'Parquet', mimeType: 'application/vnd.apache.parquet', extension: 'parquet' }] });
    if (url.searchParams.get('collection') === 'bad') return Response.json({ error: 'Unknown vector collection: bad' }, { status: 404 });
    if (url.searchParams.get('collection') === 'boom') return Response.json({ error: 'Vector export failed', message: 'adapter down' }, { status: 500 });
    return new Response(`dump of ${url.searchParams.get('collection')} as ${url.searchParams.get('format')}`);
  } });
  process.env.ORACLE_HTTP_URL = `http://localhost:${server.port}`;
});
afterAll(() => { server.stop(true); delete process.env.ORACLE_HTTP_URL; });

const models = { 'bge-m3': { collection: 'main', model: 'bge-m3', adapter: 'lancedb' }, dup: { collection: 'main', model: 'dup' }, qd: { collection: 'q', model: 'qd', adapter: 'qdrant' }, bad: { collection: 'gone', model: 'bad', adapter: 'lancedb' } };
const host = (vector: Partial<NonNullable<PluginHost['vector']>> | undefined = { models: async () => models }): PluginHost => ({ vector } as PluginHost);
const asked = (headers: Record<string, string> = {}) => new Request('http://caller.example/api/export', { method: 'POST', headers });

describe('the dump', () => {
  test('is core\'s answer, asked with the collection and the format', async () => {
    expect(await vectorOf(host()).exportPayload('bge-m3', 'csv')).toBe('dump of bge-m3 as csv');
    expect(seen.at(-1)).toMatchObject({ url: '/api/vector/export?collection=bge-m3&format=csv', auth: null });
  });
  test('is asked as the caller: the authorization, api key and cookie of the request that made the job go along; no secret is read from the env', async () => {
    process.env.ARRA_API_TOKEN = 'env-token';
    try {
      await vectorOf(host(), asked({ authorization: 'Bearer caller-1', 'x-api-key': 'k-9', cookie: 'oracle_session=s' })).exportPayload('a', 'json');
      expect(seen.at(-1)).toMatchObject({ auth: 'Bearer caller-1', key: 'k-9', cookie: 'oracle_session=s' });
      await vectorOf(host(), asked()).exportPayload('a', 'json');
      expect(seen.at(-1)!.auth).toBeNull();
    } finally { delete process.env.ARRA_API_TOKEN; }
  });
  test('a refusal is thrown with core\'s own words', async () => {
    await expect(vectorOf(host()).exportPayload('bad', 'json')).rejects.toThrow('Unknown vector collection: bad');
    await expect(vectorOf(host()).exportPayload('boom', 'json')).rejects.toThrow('adapter down');
  });
  test('core is found at ORACLE_HTTP_URL, else where the request came in, else the default port', () => {
    expect(coreBase(asked())).toBe(process.env.ORACLE_HTTP_URL!);
    expect(coreBase(asked(), {})).toBe('http://caller.example');
    expect(coreBase(undefined, { ORACLE_PORT: '47861' })).toBe('http://localhost:47861');
    expect(coreBase(undefined, {})).toBe('http://localhost:47778');
  });
});

describe('the stores are the host\'s', () => {
  test('models() and the connected store come from host.vector; a host without it says so', async () => {
    const added: unknown[] = [];
    const port = vectorOf(host({ models: async () => models, connect: async (m) => ({ query: async () => ({}) as never, queryById: async () => ({}) as never, addDocuments: async (d) => { added.push([m, d]); }, deleteDocuments: async () => {} }) }));
    expect(Object.keys(await port.models())).toEqual(['bge-m3', 'dup', 'qd', 'bad']);
    await (await port.store('qd')).addDocuments([{ id: 'a', document: 'x', metadata: {} }]);
    expect(added).toEqual([['qd', [{ id: 'a', document: 'x', metadata: {} }]]]);
    await expect(vectorOf({} as PluginHost).models()).rejects.toThrow('export needs host.vector');
  });
  test('markdown sections: one per collection of a lancedb model (a repeated collection and another adapter are skipped), an error becomes its section', async () => {
    const out = await vectorOf(host()).markdownSections();
    expect(out).toBe('# Collection: vector/main\n\ndump of bge-m3 as markdown\n\n# Collection: vector/gone\n\nError: Unknown vector collection: bad\n\n');
  });
});

describe('formatInfo', () => {
  test('the five core registers are known at once, in any case; one another plugin registered is found on core\'s list; an unknown one is not', async () => {
    const port = vectorOf(host());
    expect(await Promise.all(['json', 'jsonl', 'csv', 'markdown', 'v2', ' JSON '].map(async (f) => (await port.formatInfo(f))?.extension))).toEqual(['json', 'jsonl', 'csv', 'md', 'v2.json', 'json']);
    expect((await port.formatInfo('parquet'))?.mimeType).toBe('application/vnd.apache.parquet');
    expect(await port.formatInfo('nope')).toBeUndefined();
  });
});
