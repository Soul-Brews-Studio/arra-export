// ex-vector.ts: the default port asks core's /api/vector/export over HTTP, sends the token it was configured with, and turns a refusal
// into the message core gave. What core's HTTP API does not serve (stores, models, the markdown sections) says UNAVAILABLE.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { defaultPort, setVectorPort, UNAVAILABLE, vector } from '../ex-vector.ts';

let server: ReturnType<typeof Bun.serve>;
const seen: Array<{ url: string; auth: string | null }> = [];
beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: 'localhost', fetch(request) {
    const url = new URL(request.url);
    seen.push({ url: url.pathname + url.search, auth: request.headers.get('authorization') });
    if (url.searchParams.get('collection') === 'bad') return Response.json({ error: 'Unknown vector collection: bad' }, { status: 404 });
    if (url.searchParams.get('collection') === 'boom') return Response.json({ error: 'Vector export failed', message: 'adapter down' }, { status: 500 });
    return new Response(`dump of ${url.searchParams.get('collection')} as ${url.searchParams.get('format')}`);
  } });
  process.env.ORACLE_HTTP_URL = `http://localhost:${server.port}`;
});
afterAll(() => { server.stop(true); delete process.env.ORACLE_HTTP_URL; delete process.env.ARRA_API_TOKEN; delete process.env.ARRA_API_KEY; setVectorPort(null); });

describe('the default vector port', () => {
  test('the dump is core\'s answer, asked with the collection and the format', async () => {
    expect(await vector().exportPayload('bge-m3', 'csv')).toBe('dump of bge-m3 as csv');
    expect(seen.at(-1)).toEqual({ url: '/api/vector/export?collection=bge-m3&format=csv', auth: null });
  });
  test('the configured token goes along as a bearer (the key first)', async () => {
    process.env.ARRA_API_TOKEN = 't-1';
    await vector().exportPayload('a', 'json');
    expect(seen.at(-1)!.auth).toBe('Bearer t-1');
    process.env.ARRA_API_KEY = 'k-1';
    await vector().exportPayload('a', 'json');
    expect(seen.at(-1)!.auth).toBe('Bearer k-1');
  });
  test('a refusal is thrown with core\'s own words', async () => {
    await expect(vector().exportPayload('bad', 'json')).rejects.toThrow('Unknown vector collection: bad');
    await expect(vector().exportPayload('boom', 'json')).rejects.toThrow('adapter down');
  });
  test('stores, models and the markdown sections are unavailable until the host lends them', async () => {
    expect(() => vector().models()).toThrow(UNAVAILABLE);
    expect(() => vector().store('x')).toThrow(UNAVAILABLE);
    await expect(vector().markdownSections()).rejects.toThrow(UNAVAILABLE);
  });
  test('the five formats core registers are known, others are not; a port can be put in place and removed', () => {
    expect(['json', 'jsonl', 'csv', 'markdown', 'v2', ' JSON '].map((f) => defaultPort.formatInfo(f)?.extension)).toEqual(['json', 'jsonl', 'csv', 'md', 'v2.json', 'json']);
    expect(defaultPort.formatInfo('parquet')).toBeUndefined();
    setVectorPort({ ...defaultPort, formatInfo: () => ({ format: 'p', mimeType: 'x/p', extension: 'p' }) });
    expect(vector().formatInfo('p')?.extension).toBe('p');
    setVectorPort(null);
    expect(vector()).toBe(defaultPort);
  });
});
