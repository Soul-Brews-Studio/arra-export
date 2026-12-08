// What a job builds, with a fake vector port: the vault JSON, the markdown with its sqlite section, a vector dump in each format, and the
// ways it fails. Core's wording (src/routes/export/build.ts) is kept: 'unsupported format: x', 'vault export does not support format: csv'.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { buildDataExportPayload } from '../ex-build.ts';
import { createExportJobManager } from '../ex-jobs.ts';
import type { VectorPort } from '../ex-vector.ts';
import { useTempDb } from './fixture.ts';

let fx: ReturnType<typeof useTempDb>;
beforeAll(() => {
  fx = useTempDb();
  fx.db.run(`INSERT INTO oracle_documents (id, type, source_file, concepts, created_at, indexed_at, tenant_id) VALUES ('d1', 'learning', 'a.md', '["x"]', 1800000000, 1800000001, 'default')`);
});
afterAll(() => fx.done());

const BUILTIN = Object.fromEntries([['json', 'application/json; charset=utf-8', 'json'], ['jsonl', 'application/x-ndjson; charset=utf-8', 'jsonl'], ['csv', 'text/csv; charset=utf-8', 'csv'], ['markdown', 'text/markdown; charset=utf-8', 'md'], ['v2', 'application/json; charset=utf-8', 'v2.json']].map(([format, mimeType, extension]) => [format, { format, mimeType, extension }]));
const fake = (over: Partial<VectorPort> = {}) => fx.env({ exportPayload: async (c, f) => `dump:${c}:${f}`, markdownSections: async () => '# Collection: vector/x\n\nrows\n\n', formatInfo: async (f) => BUILTIN[f], ...over });
const build = (request: Parameters<typeof buildDataExportPayload>[0], env = fake()) => buildDataExportPayload(request, () => {}, env);

describe('buildDataExportPayload', () => {
  test('the default is the vault as JSON: format, version 1, oracleDocuments with drizzle\'s property keys', async () => {
    const out = await build({});
    expect([out.contentType, out.extension]).toEqual(['application/json; charset=utf-8', 'json']);
    const body = JSON.parse(out.data);
    expect(body).toMatchObject({ format: 'json', version: 1, tables: { oracleDocuments: [{ id: 'd1', type: 'learning', sourceFile: 'a.md', concepts: '["x"]', createdAt: 1800000000, indexedAt: 1800000001, tenantId: 'default', supersededBy: null }] } });
    expect(out.data.endsWith('}\n')).toBe(true);
  });
  test('markdown is the vector sections, then the sqlite oracle_documents section', async () => {
    const out = await build({ format: 'markdown' });
    expect([out.contentType, out.extension]).toEqual(['text/markdown; charset=utf-8', 'md']);
    expect(out.data.startsWith('# Collection: vector/x\n\nrows\n\n# Collection: sqlite/oracle_documents\n\n[')).toBe(true);
    expect(out.data.endsWith(']\n\n')).toBe(true);
  });
  test('a vector dump: default collection bge-m3, the format\'s own type and extension', async () => {
    expect(await build({ format: 'csv' })).toEqual({ data: 'dump:bge-m3:csv', contentType: 'text/csv; charset=utf-8', extension: 'csv' });
    expect(await build({ format: 'v2', collection: 'm' })).toEqual({ data: 'dump:m:v2', contentType: 'application/json; charset=utf-8', extension: 'v2.json' });
    expect((await build({ format: 'jsonl', source: 'vector' })).extension).toBe('jsonl');
  });
  test('refusals keep core\'s words', async () => {
    await expect(build({ format: 'csv', source: 'vault' })).rejects.toThrow('vault export does not support format: csv');
    await expect(build({ format: 'nope' as any })).rejects.toThrow('unsupported format: nope');
  });
  test('a dump core refuses fails the job with core\'s words, and the job says so', async () => {
    const manager = createExportJobManager({ outputDir: fx.dir });
    const { id } = manager.create({ format: 'csv' }, undefined, fake({ exportPayload: () => Promise.reject(new Error('Unknown vector collection: bge-m3')) }));
    for (let i = 0; i < 50 && manager.get(id)!.status !== 'failed'; i += 1) await Bun.sleep(10);
    expect(manager.get(id)).toMatchObject({ status: 'failed', progress: 100, error: 'Unknown vector collection: bge-m3' });
  });
});
