// The page's data layer goes through the Studio's `host` and nothing else: a fake host records every call.
import { describe, expect, test } from 'bun:test';
import { exportProgressUrl, listExportCollections, runExport, type ExportHost } from '../page/api.ts';

function fakeHost(reply: (path: string, init?: RequestInit) => unknown) {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const host: ExportHost = {
    api: (path) => `https://studio.example:47778${path}`,
    fetchJson: async <T,>(path: string, init?: RequestInit) => { calls.push({ path, init }); return reply(path, init) as T; },
  };
  return { host, calls };
}

describe('export page api (through host)', () => {
  test('lists local collections from the app route, unwrapped or enveloped', async () => {
    const { host, calls } = fakeHost(() => ({ collections: [{ name: 'a', rowCount: 2 }], formats: ['json', 'csv'] }));
    const got = await listExportCollections(host, 'local', '');
    expect(calls.map((c) => c.path)).toEqual(['/api/v1/export/app/collections']);
    expect(got).toEqual({ collections: [{ id: 'a', label: 'a', count: 2, description: undefined }], formats: ['json', 'csv'] });
  });

  test('Oracle v2 listing goes through the proxy route with the normalised base url', async () => {
    const { host, calls } = fakeHost(() => ({ data: { collections: ['x'] } }));
    const got = await listExportCollections(host, 'oracle-v2', 'old.example');
    expect(calls[0].path).toBe('/api/v1/export/oracle-v2/collections?baseUrl=http%3A%2F%2Fold.example');
    expect(got.formats).toEqual(['json', 'csv', 'markdown']);
  });

  test('a local run posts the payload and the download link follows host.api', async () => {
    const { host, calls } = fakeHost(() => ({ jobId: 'j1', status: 'completed', filename: 'a.json' }));
    const run = await runExport(host, { source: 'local', collection: 'a', format: 'json', includeGraph: false, oracleV2Url: '' });
    expect(calls[0].path).toBe('/api/v1/export/app/run');
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ collection: 'a', format: 'json', includeGraph: false });
    expect(run.link).toEqual({ url: 'https://studio.example:47778/api/v1/export/app/download/j1', filename: 'a.json' });
    expect(run.patch.status).toBe('done');
  });

  test('Oracle v2 refuses jsonl before any request; a response with no link is an error', async () => {
    const { host, calls } = fakeHost(() => ({}));
    await expect(runExport(host, { source: 'oracle-v2', collection: 'a', format: 'jsonl', includeGraph: true, oracleV2Url: '' })).rejects.toThrow('JSON, CSV and Markdown');
    expect(calls).toEqual([]);
    await expect(runExport(host, { source: 'local', collection: 'a', format: 'json', includeGraph: true, oracleV2Url: '' })).rejects.toThrow('download URL');
  });

  test('the progress stream url is on the host', () => {
    expect(exportProgressUrl(fakeHost(() => ({})).host, 'j 1')).toBe('https://studio.example:47778/api/v1/export/progress?jobId=j%201');
  });
});
