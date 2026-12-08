// plugin.json: the 19 routes of core's routes.gen.ts, same paths and methods; a named function behind each handler; the db block adopts
// the one table; the page, menu and tier are what the issue says. (Core's route list is read from a checkout when there is one.)
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plugin from '../index.ts';
import { CORE, coreHasExport, manifest, root } from './helpers.ts';

const routes: Array<{ path: string; methods: string[]; handler: string }> = manifest.apiRoutes;
const OLD = [
  'POST /api/export', 'GET /api/export/:id', 'GET /api/export/:id/download', 'GET /api/export/app', 'GET /api/export/app/collections', 'GET /api/export/app/download/:jobId',
  'POST /api/export/app/run', 'POST /api/export/batch', 'GET /api/export/collections', 'GET /api/export/documents/:collection', 'GET /api/export/history',
  'GET /api/export/history/:jobId/download', 'POST /api/export/import', 'GET /api/export/oracle-v2/collections', 'GET /api/export/progress', 'GET /api/export/progress/:jobId',
  'POST /api/export/run', 'GET /api/export/stats', 'POST /api/export/test-connection',
];

describe('plugin.json', () => {
  test('declares every old URL once, with the same method', () => {
    expect(routes.map((r) => `${r.methods.join(',')} ${r.path}`).sort()).toEqual([...OLD].sort());
    for (const r of routes) expect(r.methods.length).toBe(1);
  });
  test('every handler is a named function export, and no two routes share one', () => {
    for (const r of routes) expect([r.handler, typeof (plugin as any)[r.handler]]).toEqual([r.handler, 'function']);
    expect(new Set(routes.map((r) => r.handler)).size).toBe(routes.length);
    expect(typeof (plugin as any)[manifest.lifecycle.init]).toBe('function');
  });
  test('identity: name export, standard tier, adopts export_jobs through a migrations folder that exists', () => {
    expect(manifest).toMatchObject({ name: 'export', tier: 'standard', entry: './index.ts', db: { migrations: './migrations', tables: ['export_jobs'], adopts: ['export_jobs'] } });
    expect(existsSync(join(root, 'LICENSE'))).toBe(true);
    expect(existsSync(join(root, 'migrations', 'meta', '_journal.json'))).toBe(true);
  });
  test('the list is core\'s routes.gen.ts, spec for spec (while the checkout still has it; after the removal the list above is the record)', async () => {
    if (!coreHasExport) return;
    const gen = readFileSync(join(CORE, 'src/routes/export/routes.gen.ts'), 'utf8');
    const specs = [...gen.matchAll(/spec: '([A-Z]+ [^']+)'/g)].map((m) => m[1]!);
    expect(specs.sort()).toEqual([...OLD].sort());
  });
  test('the host block asks for what the code uses and for nothing else: db, tenant, vector; writes to db (export_jobs only) and vector (import)', () => {
    expect(manifest.sdk).toBe('^0.2.3');   // rawBody on the import route is 0.2.3
    expect(manifest.host).toEqual({ needs: ['db', 'tenant', 'vector'], write: ['db', 'vector'] });
    const code = readdirSync(root).filter((f) => /^ex-.*\.ts$/.test(f)).map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
    for (const [member, used] of [['db', /host\.db\b/], ['tenant', /host\.tenant\b/], ['vector', /host\.vector\b/], ['auth', /host\.auth\b/], ['settings', /host\.settings\b/], ['audit', /host\.audit\b/]] as const) {
      expect([member, manifest.host.needs.includes(member) === used.test(code)]).toEqual([member, true]);
    }
  });
  test('only the import route takes its body as raw bytes (a raw ndjson body is lost to the host\'s parser otherwise)', () => {
    expect(routes.filter((r: any) => r.rawBody).map((r: any) => `${r.methods[0]} ${r.path}`)).toEqual(['POST /api/export/import']);
  });
  test('the routes that build a big answer in memory have a handler limit of their own, under the 30 s the HTTP layer allows', () => {
    const limits = Object.fromEntries(routes.filter((r: any) => r.timeoutMs).map((r: any) => [`${r.methods[0]} ${r.path}`, r.timeoutMs]));
    expect(limits).toEqual({ 'GET /api/export/app': 25000, 'POST /api/export/app/run': 25000, 'POST /api/export/batch': 25000, 'GET /api/export/stats': 25000, 'GET /api/export/documents/:collection': 25000 });
  });
});
