// The job manager (copy of core's jobs.ts): states, progress, files, tenant isolation, the 404 / 409 answers. The builder is injected.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createExportJobManager } from '../ex-jobs.ts';
import { useTempDb } from './fixture.ts';

let fx: ReturnType<typeof useTempDb>;
beforeAll(() => { fx = useTempDb(); });
afterAll(() => fx.done());

const settled = async (m: ReturnType<typeof createExportJobManager>, id: string, tenant?: string) => {
  for (let i = 0; i < 100; i += 1) { const j = m.get(id, tenant); if (j && (j.status === 'completed' || j.status === 'failed')) return j; await Bun.sleep(5); }
  throw new Error('did not settle');
};

describe('createExportJobManager', () => {
  test('queued first, then running with the builder\'s progress, then completed with a file whose size is the bytes written', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const m = createExportJobManager({ outputDir: fx.dir, id: () => 'job-a', now: () => new Date('2026-12-08T00:00:00.000Z'), build: async (_r, progress) => { progress(40); await gate; return { data: 'ünï', contentType: 'text/plain', extension: 'tx/t' }; } });
    const made = m.create({ format: 'csv' }, undefined, fx.env());
    expect(made).toMatchObject({ id: 'job-a', status: 'queued', format: 'csv', source: 'vector', progress: 0, createdAt: '2026-12-08T00:00:00.000Z' });
    await Bun.sleep(10);
    expect(m.get('job-a')).toMatchObject({ status: 'running', progress: 40 });
    release();
    const done = await settled(m, 'job-a');
    expect(done).toMatchObject({ status: 'completed', progress: 100, filename: 'oracle-export-job-a.txt', contentType: 'text/plain', sizeBytes: 5, downloadUrl: '/api/v1/export/job-a/download' });
    expect(readFileSync(join(fx.dir, 'oracle-export-job-a.txt'), 'utf8')).toBe('ünï');
    expect('filePath' in done).toBe(false);
  });
  test('a builder that throws makes a failed job with the message, progress 100', async () => {
    const m = createExportJobManager({ outputDir: fx.dir, build: async () => { throw new Error('no space'); } });
    const { id } = m.create({}, undefined, fx.env());
    expect(await settled(m, id)).toMatchObject({ status: 'failed', progress: 100, error: 'no space' });
    expect(await m.download(id)).toMatchObject({ ok: false, status: 409, body: { error: 'Export job is not ready' } });
  });
  test('download: the file with core\'s three headers; unknown id is 404', async () => {
    const m = createExportJobManager({ outputDir: fx.dir, id: () => 'job-d', build: async () => ({ data: '{}', contentType: 'application/json', extension: 'json' }) });
    m.create({}, undefined, fx.env()); await settled(m, 'job-d');
    const res = await m.download('job-d');
    expect(res.ok).toBe(true);
    if (res.ok) expect([res.response.headers.get('content-type'), res.response.headers.get('content-disposition'), res.response.headers.get('x-export-job-id'), await res.response.text()])
      .toEqual(['application/json', 'attachment; filename="oracle-export-job-d.json"', 'job-d', '{}']);
    expect(await m.download('nope')).toEqual({ ok: false, status: 404, body: { error: 'Export job not found', id: 'nope' } });
  });
  test('a tenant\'s job is invisible to another tenant, visible to itself and to a request that names none; its file lands in the tenant folder', async () => {
    const m = createExportJobManager({ outputDir: join(fx.dir, 'exports'), id: () => 'job-t', build: async () => ({ data: 'x', contentType: 'text/plain', extension: 'txt' }) });
    m.create({}, 'acme', fx.env()); await settled(m, 'job-t', 'acme');
    expect(m.get('job-t', 'zeta')).toBeNull();
    expect((await m.download('job-t', 'zeta')).ok).toBe(false);
    expect(m.get('job-t')?.status).toBe('completed');
    expect(m.get('job-t', 'acme')?.tenantId).toBe('acme');
    expect(readFileSync(join(fx.dir, 'tenants', 'acme', 'exports', 'oracle-export-job-t.txt'), 'utf8')).toBe('x');
  });
});
