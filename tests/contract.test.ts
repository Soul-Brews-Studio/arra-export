// The loader contract: this plugin goes through arra's REAL loader (src/plugins/unified-loader.ts, with a database so `db` migrates) and
// the catalog reader (src/catalog/installed.ts, what `installPlugin` runs on a fresh clone). Needs arra's checkout (ARRA_CORE).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { installCopy } from './core-app.ts';
import { CORE, coreHasExport, hasCore, manifest } from './helpers.ts';

const tmp = mkdtempSync(join(tmpdir(), 'arra-export-contract-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const arra = (file: string) => import(join(CORE, 'src', file));

async function load() {
  const { loadUnifiedPlugins } = await arra('plugins/unified-loader.ts');
  const dir = mkdtempSync(join(tmp, 'p-'));
  installCopy(dir);
  const sqlite = new Database(join(dir, 'oracle.db'));
  sqlite.run('CREATE TABLE plugin_tables (table_name text PRIMARY KEY, plugin text NOT NULL, adopted_at integer NOT NULL)');
  sqlite.run("CREATE TABLE export_jobs (id text PRIMARY KEY NOT NULL, collection text NOT NULL, format text NOT NULL, timestamp integer NOT NULL, status text NOT NULL, tenant_id text DEFAULT 'default' NOT NULL)");
  const warnings: string[] = [];
  const runtime = await loadUnifiedPlugins({ dirs: [dir], warn: (m: string) => warnings.push(m), timeoutMs: 2000, db: { sqlite, migrate: true } });
  await runtime.init();
  return { runtime, warnings, dir: join(dir, 'export') };
}

describe.skipIf(!hasCore)('the loader accepts the plugin', () => {
  test('one plugin, no warnings, status ok, 19 routes, no tools, the menu entry registered', async () => {
    const { runtime, warnings } = await load();
    expect(warnings).toEqual([]);
    expect(runtime.pluginCount).toBe(1);
    expect(runtime.pluginStatuses()).toEqual([{ name: 'export', status: 'ok' }]);
    expect(runtime.routes.length).toBe(manifest.apiRoutes.length);
    expect(runtime.mcpTools).toEqual([]);
    expect(runtime.menu.map((m: any) => m.path)).toEqual(['/export']);
  });

  test('the catalog reader keeps the page bundle, the menu tab, the tier and what it provides', async () => {
    const { readInstalled } = await arra('catalog/installed.ts');
    const { dir } = await load();
    const found = readInstalled(dir);
    expect(found).not.toBeNull();
    expect(found.def).toMatchObject({ name: 'export', tier: 'standard' });
    expect(found.def.pages).toEqual(manifest.pages);
    expect(found.def.menu).toEqual([expect.objectContaining({ section: 'settings', label: 'Export', path: '/export', order: 70 })]);
    expect([...found.def.provides].sort()).toEqual(['api', 'menu', 'page']);
  });

  test('core has no built-in `export` any more, and says where it went; the name is the plugin\'s, so the saved on/off state carries over (checked once the routes are gone from the checkout)', async () => {
    if (coreHasExport) return;
    const { BUILTIN_PLUGINS } = await arra('catalog/builtin.ts');
    const { MOVED } = await arra('catalog/moved.ts');
    expect(BUILTIN_PLUGINS.find((p: any) => p.name === 'export')).toBeUndefined();
    expect(MOVED.export).toEqual({ repo: 'Soul-Brews-Studio/arra-export', paths: ['/api/export'] });
  });
});
