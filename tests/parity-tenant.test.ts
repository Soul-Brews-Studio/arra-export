// Tenants: the X-Oracle-Tenant header scopes history, documents, counts, jobs and artifacts in core; the plugin gets the tenant from ctx.host.tenant.
// The header rules themselves (invalid, conflicting, tokens, API keys) are core's fetch layer: those tests send the request through the real app.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { buildWorld, type World } from './core-app.ts';
import { both } from './compare.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { bothRuns, idOf, mockOracleV2, settle, step, viaPlugin, type Step } from './flow.ts';
import { hasCore, post, type Fetch } from './helpers.ts';

let w: World;
beforeAll(async () => {
  if (!hasCore) return;
  w = await buildWorld('parity-tenant');
  w.sqlite.run(`INSERT INTO forum_threads (title, created_at, updated_at, tenant_id) VALUES ('acme thread', 1800000000000, 1800000000000, 'acme')`);
  w.sqlite.run(`INSERT INTO oracle_documents (id, type, source_file, concepts, created_at, updated_at, indexed_at, tenant_id) VALUES ('t1', 'learning', 'ψ/t.md', '[]', 1800000000000, 1800000000000, 1800000000000, 'acme')`);
});
afterAll(() => w?.cleanup());

const acme = { 'x-oracle-tenant': 'acme' };
const other = { 'x-oracle-tenant': 'zeta' };

describe.skipIf(!hasCore)('tenant scoping answers as core does', () => {
  for (const path of ['/api/export/collections', '/api/export/documents/forum_threads', '/api/export/documents/oracle_documents', '/api/export/app/collections', '/api/export/app?collection=forum_threads',
    '/api/export/app?collection=forum_threads&includeGraph=true', '/api/export/history', '/api/export/stats']) {
    for (const [label, headers] of [['acme', acme], ['zeta', other], ['legacy header', { 'x-tenant-id': 'acme' }], ['org header', { 'x-org-id': 'acme' }]] as Array<[string, Record<string, string>]>) {
      test(`${label}: ${path}`, async () => { await both(w.core, path, { headers }); });
    }
  }
  test('batch ignores the tenant, as core does', async () => { await both(w.core, '/api/export/batch', post({ collections: ['forum_threads'], format: 'json' }, acme), { binary: true }); });
  test('an invalid or conflicting tenant is core\'s 400', async () => {
    for (const headers of [{ 'x-oracle-tenant': 'bad id!' }, { 'x-oracle-tenant': 'a', 'x-tenant-id': 'b' }, { 'x-oracle-tenant': '__x/' }] as Array<Record<string, string>>) {
      const { plugin } = await both(w.core, '/api/export/history', { headers }, { plugin: w.wired });
      expect(plugin.status).toBe(400);
    }
  });
  test('ORACLE_TENANT_TOKENS: the tenant token is required, as in core', async () => {
    process.env.ORACLE_TENANT_TOKENS = 'acme=s3cret';
    try {
      for (const headers of [acme, { ...acme, 'x-oracle-tenant-token': 'wrong' }, { ...acme, 'x-oracle-tenant-token': 's3cret' }, other]) await both(w.core, '/api/export/history', { headers }, { plugin: w.wired });
    } finally { delete process.env.ORACLE_TENANT_TOKENS; }
  });
  test('ORACLE_TENANT_API_KEYS: an API key names the tenant', async () => {
    process.env.ORACLE_TENANT_API_KEYS = 'acme=key-1';
    try {
      for (const headers of [{ 'x-api-key': 'key-1' }, { authorization: 'Bearer key-1' }, { 'x-api-key': 'nope' }, { 'x-api-key': 'key-1', 'x-oracle-tenant': 'zeta' }] as Array<Record<string, string>>) await both(w.core, '/api/export/history', { headers }, { plugin: w.wired });
    } finally { delete process.env.ORACLE_TENANT_API_KEYS; }
  });

  const flow = (headers: Record<string, string>) => async (f: Fetch): Promise<Step[]> => {
    const out: Step[] = [];
    const made = await step(f, 'create', '/api/export', { ...post({}), headers: { 'content-type': 'application/json', ...headers } }); out.push(made.res);
    const id = idOf(made.json);
    await settle(f, id, headers);
    for (const [name, h] of [['same tenant', headers], ['other tenant', other], ['no tenant', {}]] as const) {
      out.push((await step(f, `get ${name}`, `/api/export/${id}`, { headers: h })).res);
      out.push((await step(f, `download ${name}`, `/api/export/${id}/download`, { headers: h })).res);
      out.push((await step(f, `progress ${name}`, `/api/export/progress/${id}`, { headers: h })).res);
    }
    const run = await step(f, 'app run', '/api/export/app/run', { ...post({ collection: 'forum_threads' }), headers: { 'content-type': 'application/json', ...headers } }); out.push(run.res);
    for (const [name, h] of [['same', headers], ['other', other], ['none', {}]] as const) out.push((await step(f, `app download ${name}`, `/api/export/app/download/${run.json?.jobId}`, { headers: h })).res);
    const hist = await step(f, 'history run', '/api/export/run', { ...post({ collection: 'c', format: 'json' }), headers: { 'content-type': 'application/json', ...headers } }); out.push(hist.res);
    return out;
  };
  test('jobs, artifacts and history of one tenant are seen only by it', async () => {
    const [a, b] = await bothRuns(w.core, flow(acme));
    expect(b).toEqual(a);
    expect(a.filter((s) => s.step.endsWith('other tenant') || s.step.endsWith('other')).every((s) => s.status === 404)).toBe(true);
  });

  test('an Oracle v2 artifact of a tenant is written under that tenant\'s folder, and read back from it', async () => {
    const v2 = mockOracleV2();
    try {
      const run = (f: Fetch) => step(f, 'run', '/api/export/run', { ...post({ collection: 'notes', format: 'json', oracleV2Url: v2.url }), headers: { 'content-type': 'application/json', ...acme } });
      const [a, b] = await bothRuns(w.core, run);
      expect(b.res).toEqual(a.res);
      expect(existsSync(join(w.tmp, 'exports', 'tenants', 'acme', 'oracle-v2'))).toBe(true);
      for (const [f, made] of [[w.core, a], [viaPlugin, b]] as const) {
        const dl = await step(f, 'dl', `/api/export/history/${idOf(made.json)}/download`, { headers: acme });
        expect([dl.res.status, dl.res.body.includes('First')]).toEqual([200, true]);
      }
    } finally { v2.stop(); }
  });
});
