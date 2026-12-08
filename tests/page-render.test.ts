// Render smoke test: the page source is bundled with @arra/ui swapped for tests/page-ui-stub.tsx and React taken from
// arra's checkout (the plugin repo has no node_modules; left external so page and renderer share one React), then server-rendered. Skips without ARRA_CORE (hasCore).
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CORE, hasCore, root } from './helpers.ts';
import type { ExportHost } from '../page/api.ts';

const suite = hasCore ? describe : describe.skip;

suite('export page render', () => {
  test('Page renders its header, source switch, collection and format pickers, and the idle progress card', async () => {
    const entry = join(mkdtempSync(join(tmpdir(), 'export-page-')), 'entry.tsx');
    writeFileSync(entry, [
      `import mod from ${JSON.stringify(join(root, 'page/index.tsx'))};`,
      `import { ProgressCard } from ${JSON.stringify(join(root, 'page/ExportParts.tsx'))};`,
      `export { mod, ProgressCard };`,
    ].join('\n'));
    const built = await Bun.build({
      entrypoints: [entry], target: 'bun', format: 'esm', minify: false,
      jsx: { runtime: 'automatic', development: false },
      plugins: [{
        name: 'stand-ins', setup(b) {
          b.onResolve({ filter: /^@arra\/ui$/ }, () => ({ path: join(root, 'tests/page-ui-stub.tsx') }));
          b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (a) => ({ path: Bun.resolveSync(a.path, CORE), external: true }));   // external: one React for the page and the renderer
        },
      }],
    });
    expect(built.logs.map(String)).toEqual([]);
    const out = join(mkdtempSync(join(tmpdir(), 'export-page-')), 'built.mjs');
    writeFileSync(out, await built.outputs[0].text());
    const { mod, ProgressCard } = await import(out);
    const { renderToStaticMarkup } = await import(Bun.resolveSync('react-dom/server', CORE));
    const { createElement } = await import(Bun.resolveSync('react', CORE));

    expect(mod.name).toBe('export');
    const host: ExportHost = { api: (p) => p, fetchJson: async () => { throw new Error('no network in a server render'); } };
    const html: string = renderToStaticMarkup(createElement(mod.Page, { host, options: {}, params: {} }));
    expect(html).toContain('<h1>Export</h1>');
    expect(html).toContain('This oracle');
    expect(html).toContain('Oracle v2 backend');
    expect(html).toContain('No collections loaded');
    expect(html).toContain('Export and prepare download');
    expect(html).toContain('Ready to export');
    expect(html).toContain('role="radiogroup" aria-label="Export format"');
    expect(html).not.toContain('Oracle v2 URL');   // the v2 url box only shows once the source is switched

    const done = renderToStaticMarkup(createElement(ProgressCard, {
      state: { status: 'done', jobId: 'j1', progress: 100, fileSizeEstimate: 2048, filename: 'a.json' },
      link: { url: '/api/v1/export/app/download/j1', filename: 'a.json' }, onRetry: () => {},
    }));
    expect(done).toContain('href="/api/v1/export/app/download/j1"');
    expect(done).toContain('download="a.json"');
    expect(done).toContain('2.0 KB');
    expect(done).toContain('aria-valuenow="100"');
  });
});
