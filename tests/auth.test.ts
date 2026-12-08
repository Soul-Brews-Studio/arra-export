// Who may call the routes. Core's token check (ARRA_API_KEY, ARRA_API_TOKEN) used to miss plugin routes (they were answered before its
// hooks ran), so the plugin carried a copy of it. #3152 guards plugin routes in the host, the copy is gone, and this file is the proof
// it can be: on the real app (the real loader, the real guard) every route answers 401 without the token with core's exact body, a
// refused write writes nothing, and the right token goes through. The canary sits beside them: if the host stops guarding plugin
// routes, a route with no check of its own answers 200 again and the canary says so.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWorld, type World } from './core-app.ts';
import { both } from './compare.ts';
import { hasCore, manifest, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (hasCore) w = await buildWorld('auth'); });
afterAll(() => { delete process.env.ARRA_API_TOKEN; delete process.env.ARRA_API_KEY; w?.cleanup(); });

const concrete = (path: string) => path.replace(':id', 'x').replace(':jobId', 'x').replace(':collection', 'oracle_documents') + (path === '/api/export/app' ? '?collection=oracle_documents' : '');
const ROUTES: Array<[string, string]> = manifest.apiRoutes.map((r: any) => [r.methods[0], concrete(r.path)]);
const init = (method: string, headers: Record<string, string> = {}): RequestInit => (method === 'POST' ? { ...post({ collection: 'oracle_documents', format: 'json', collections: ['oracle_documents'] }, headers) } : { method, headers });
const jobs = () => (w.sqlite.query('SELECT count(*) AS n FROM export_jobs').get() as { n: number }).n;

describe.skipIf(!hasCore)('ARRA_API_TOKEN', () => {
  beforeAll(() => { process.env.ARRA_API_TOKEN = 'secret'; });
  afterAll(() => { delete process.env.ARRA_API_TOKEN; });

  test('CANARY: a plugin route with no check of its own answers 401 without a token (the host guards it, #3152)', async () => {
    const dir = join(w.tmp, 'canary'); mkdirSync(join(dir, 'canary'), { recursive: true });
    writeFileSync(join(dir, 'canary', 'plugin.json'), JSON.stringify({ name: 'canary', version: '0.0.1', entry: './index.ts', apiRoutes: [{ path: '/api/export/canary', methods: ['GET'], handler: 'h' }] }));
    writeFileSync(join(dir, 'canary', 'index.ts'), 'export const h = () => ({ reached: true });');
    const f = await w.make([dir], 'export');
    expect((await f('/api/export/canary')).status).toBe(401);
    expect((await f('/api/export/canary', { headers: { authorization: 'Bearer secret' } })).status).toBe(200);
  });

  for (const [method, path] of ROUTES) test(`${method} ${path} is 401 without a token, with core's exact body`, async () => {
    const { plugin } = await both(w.core, path, init(method), { plugin: w.wired });
    expect(plugin.status).toBe(401);
  });

  test('a wrong token and a malformed header are 401; the right token goes through; a refused write wrote nothing', async () => {
    const before = jobs();
    for (const authorization of ['Bearer wrong', 'Basic secret', 'Bearer', 'secret']) {
      for (const [method, path] of [['POST', '/api/export/run'], ['POST', '/api/export/app/run'], ['POST', '/api/export']]) expect((await w.wired(path!, init(method!, { authorization }))).status).toBe(401);
    }
    expect(jobs()).toBe(before);
    expect((await w.wired('/api/export/stats', { headers: { authorization: 'Bearer secret' } })).status).toBe(200);
    expect((await w.wired('/api/export/stats', { headers: { authorization: 'Bearer   secret  ' } })).status).toBe(200);
    expect((await w.wired('/api/export/run', post({ collection: 'c', format: 'json' }, { authorization: 'Bearer secret' }))).status).toBe(201);
    expect(jobs()).toBe(before + 1);
  });

  test('an unauthenticated request with a bad body is 401, not 422 (no validation detail leaks to a caller without the token)', async () => {
    expect((await w.wired('/api/export/batch', post({}))).status).toBe(401);
  });

  test('test-connection will not open a file for a caller without the token', async () => {
    expect((await w.wired('/api/export/test-connection', post({ dbPath: w.dbPath }))).status).toBe(401);
  });
});

describe.skipIf(!hasCore)('ARRA_API_KEY', () => {
  beforeAll(() => { process.env.ARRA_API_KEY = 'k-1'; });
  afterAll(() => { delete process.env.ARRA_API_KEY; });

  test('401 api_key_auth_required with core\'s exact body, missing and invalid', async () => {
    for (const headers of [{}, { authorization: 'Bearer nope' }] as Array<Record<string, string>>) for (const [method, path] of ROUTES.slice(0, 6)) {
      const { plugin } = await both(w.core, path, init(method, headers), { plugin: w.wired });
      expect(plugin.status).toBe(401);
    }
  });
  test('the right key goes through', async () => { expect((await w.wired('/api/export/stats', { headers: { authorization: 'Bearer k-1' } })).status).toBe(200); });
});
