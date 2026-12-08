// What a job builds, with a fake vector port: the vault JSON, the markdown with its sqlite section, a vector dump in each format, and the
// ways it fails. Core's wording (src/routes/export/build.ts) is kept: 'unsupported format: x', 'vault export does not support format: csv'.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { buildDataExportPayload } from '../ex-build.ts';
import { createExportJobManager } from '../ex-jobs.ts';
import { defaultPort, setVectorPort, UNAVAILABLE, type VectorPort } from '../ex-vector.ts';
import { useTempDb } from './fixture.ts';

let fx: ReturnType<typeof useTempDb>;
beforeAll(() => {
  fx = useTempDb();
  fx.db.run(`INSERT INTO oracle_documents (id, type, source_file, concepts, created_at, indexed_at, tenant_id) VALUES ('d1', 'learning', 'a.md', '["x"]', 1800000000, 1800000001, 'default')`);
});
afterAll(() => { setVectorPort(null); fx.done(); });

const fake = (over: Partial<VectorPort> = {}): VectorPort => ({ ...defaultPort, exportPayload: async (c, f) => `dump:${c}:${f}`, markdownSections: async () => '# Collection: vector/x\n\nrows\n\n', ...over });

describe('buildDataExportPayload', () => {
  test('the default is the vault as JSON: format, version 1, oracleDocuments with drizzle\'s property keys', async () => {
    const out = await buildDataExportPayload({});
    expect([out.contentType, out.extension]).toEqual(['application/json; charset=utf-8', 'json']);
    const body = JSON.parse(out.data);
    expect(body).toMatchObject({ format: 'json', version: 1, tables: { oracleDocuments: [{ id: 'd1', type: 'learning', sourceFile: 'a.md', concepts: '["x"]', createdAt: 1800000000, indexedAt: 1800000001, tenantId: 'default', supersededBy: null }] } });
    expect(out.data.endsWith('}\n')).toBe(true);
  });
  test('markdown is the vector sections, then the sqlite oracle_documents section', async () => {
    setVectorPort(fake());
    const out = await buildDataExportPayload({ format: 'markdown' });
    expect([out.contentType, out.extension]).toEqual(['text/markdown; charset=utf-8', 'md']);
    expect(out.data.startsWith('# Collection: vector/x\n\nrows\n\n# Collection: sqlite/oracle_documents\n\n[')).toBe(true);
    expect(out.data.endsWith(']\n\n')).toBe(true);
  });
  test('a vector dump: default collection bge-m3, the format\'s own type and extension', async () => {
    setVectorPort(fake());
    expect(await buildDataExportPayload({ format: 'csv' })).toEqual({ data: 'dump:bge-m3:csv', contentType: 'text/csv; charset=utf-8', extension: 'csv' });
    expect(await buildDataExportPayload({ format: 'v2', collection: 'm' })).toEqual({ data: 'dump:m:v2', contentType: 'application/json; charset=utf-8', extension: 'v2.json' });
    expect((await buildDataExportPayload({ format: 'jsonl', source: 'vector' })).extension).toBe('jsonl');
  });
  test('refusals keep core\'s words', async () => {
    setVectorPort(fake());
    await expect(buildDataExportPayload({ format: 'csv', source: 'vault' })).rejects.toThrow('vault export does not support format: csv');
    await expect(buildDataExportPayload({ format: 'nope' as any })).rejects.toThrow('unsupported format: nope');
  });
  test('without a vector port a vector job fails with the reason, and the job says so', async () => {
    setVectorPort({ ...defaultPort, exportPayload: () => Promise.reject(new Error(UNAVAILABLE)) });
    const manager = createExportJobManager({ outputDir: fx.dir });
    const { id } = manager.create({ format: 'csv' });
    for (let i = 0; i < 50 && manager.get(id)!.status !== 'failed'; i += 1) await Bun.sleep(10);
    expect(manager.get(id)).toMatchObject({ status: 'failed', progress: 100, error: UNAVAILABLE });
  });
});
