// Does arra's token check cover plugin routes? Measured on the real app: NO (a plugin route is answered in an onRequest hook before the
// onBeforeHandle hooks run; #3152 fixes it in the host). So every handler asks ex-guard.ts first. The canary proves the hole; the rest
// show that all 19 routes answer 401 with core's exact body, that a refused write wrote nothing, and that the right token goes through.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWorld, type World } from './core-app.ts';
import { both } from './compare.ts';
import { call, hasCore, manifest, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (hasCore) w = await buildWorld(); });
afterAll(() => { delete process.env.ARRA_API_TOKEN; delete process.env.ARRA_API_KEY; w?.cleanup(); });

const concrete = (path: string) => path.replace(':id', 'x').replace(':jobId', 'x').replace(':collection', 'oracle_documents') + (path === '/api/export/app' ? '?collection=oracle_documents' : '');   // a valid query: core validates before it checks the token
const ROUTES: Array<[string, string]> = manifest.apiRoutes.map((r: any) => [r.methods[0], concrete(r.path)]);
const init = (method: string, headers: Record<string, string> = {}): RequestInit => (method === 'POST' ? { ...post({ collection: 'oracle_documents', format: 'json', collections: ['oracle_documents'] }, headers) } : { method, headers });

describe.skipIf(!hasCore)('ARRA_API_TOKEN', () => {
  beforeAll(() => { process.env.ARRA_API_TOKEN = 'secret'; });
  afterAll(() => { delete process.env.ARRA_API_TOKEN; });

  test('CANARY: a plugin route with no check of its own answers 200 without a token; core\'s own route answers 401', async () => {
    const dir = join(w.tmp, 'canary'); mkdirSync(join(dir, 'canary'), { recursive: true });
    writeFileSync(join(dir, 'canary', 'plugin.json'), JSON.stringify({ name: 'canary', version: '0.0.1', entry: './index.ts', apiRoutes: [{ path: '/api/export/canary', methods: ['GET'], handler: 'h' }] }));
    writeFileSync(join(dir, 'canary', 'index.ts'), 'export const h = () => ({ reached: true });');
    const f = await w.make([dir], 'export');
    expect((await w.core('/api/export/stats')).status).toBe(401);
    const canary = await f('/api/export/canary');
    expect(canary.status).toBe(200);   // if this turns 401, arra now guards plugin routes: PHASE-B.md can drop ex-guard.ts
  });

  for (const [method, path] of ROUTES) test(`${method} ${path} is 401 without a token, with core's exact body`, async () => {
    const { plugin } = await both(w.core, path, init(method));
    expect(plugin.status).toBe(401);
  });

  test('a wrong token and a malformed header are 401; the right token goes through; a refused write wrote nothing', async () => {
    const before = (w.sqlite.query('SELECT count(*) AS n FROM export_jobs').get() as { n: number }).n;
    for (const authorization of ['Bearer wrong', 'Basic secret', 'Bearer', 'secret']) {   // eslint-disable-line
      for (const [method, path] of [['POST', '/api/export/run'], ['POST', '/api/export/app/run'], ['POST', '/api/export']]) expect((await call(path, init(method!, { authorization }))).status).toBe(401);
    }
    expect((w.sqlite.query('SELECT count(*) AS n FROM export_jobs').get() as { n: number }).n).toBe(before);
    expect((await call('/api/export/stats', { headers: { authorization: 'Bearer secret' } })).status).toBe(200);
    expect((await call('/api/export/stats', { headers: { authorization: 'Bearer   secret  ' } })).status).toBe(200);
    expect((await call('/api/export/run', post({ collection: 'c', format: 'json' }, { authorization: 'Bearer secret' }))).status).toBe(201);
  });

  test('an unauthenticated request with a bad body is 401, not 422 (no validation detail leaks to a caller without the token)', async () => {
    expect((await call('/api/export/batch', post({}))).status).toBe(401);
  });

  test('test-connection will not open a file for a caller without the token', async () => {
    expect((await call('/api/export/test-connection', post({ dbPath: w.dbPath }))).status).toBe(401);
  });
});

describe.skipIf(!hasCore)('ARRA_API_KEY', () => {
  beforeAll(() => { process.env.ARRA_API_KEY = 'k-1'; });
  afterAll(() => { delete process.env.ARRA_API_KEY; });

  test('401 api_key_auth_required with core\'s exact body, missing and invalid', async () => {
    for (const headers of [{}, { authorization: 'Bearer nope' }] as Array<Record<string, string>>) for (const [method, path] of ROUTES.slice(0, 6)) {
      const { plugin } = await both(w.core, path, init(method, headers));
      expect(plugin.status).toBe(401);
    }
  });
  test('the right key goes through', async () => { expect((await call('/api/export/stats', { headers: { authorization: 'Bearer k-1' } })).status).toBe(200); });
});
