// Multi-step flows run once against core and once against the plugin; the transcripts (ids, clocks masked) must be equal.
import { call, type Fetch } from './helpers.ts';
import { steady } from './compare.ts';

export const viaPlugin: Fetch = (path, init) => call(path, init);
export type Step = { step: string; status: number; type: string | null; disposition: string | null; body: string };

export async function step(f: Fetch, name: string, path: string, init?: RequestInit): Promise<{ res: Step; json: any }> {
  const res = await f(path, init);
  const text = await res.text();
  let json: any; try { json = JSON.parse(text); } catch { /* not json */ }
  return { json, res: { step: name, status: res.status, type: res.headers.get('content-type'), disposition: steady(res.headers.get('content-disposition') ?? ''), body: steady(text) } };
}

/** Poll GET /api/export/:id until the job leaves queued/running. */
export async function settle(f: Fetch, id: string, headers: Record<string, string> = {}): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const { json } = await step(f, 'poll', `/api/export/${id}`, { headers });
    if (['completed', 'failed'].includes(json?.job?.status)) return;
    await Bun.sleep(20);
  }
  throw new Error(`job ${id} did not settle`);
}

/** The id a create answer holds (job.id, jobId or job.id of a history run). */
export const idOf = (json: any): string => json?.job?.id ?? json?.jobId ?? json?.data?.job?.id;

/** A tiny Oracle v2 backend: /api/collections and /api/documents?collection=. */
export function mockOracleV2() {
  const server = Bun.serve({
    port: 0, hostname: 'localhost',
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/api/collections') return Response.json({ collections: [{ name: 'notes', count: 2 }, { name: 'empty', count: 0 }] });
      if (url.pathname === '/api/documents') {
        const docs = url.searchParams.get('collection') === 'notes'
          ? [{ id: 'a1', title: 'First "note"', content: 'hello\nworld', concepts: ['x', 'y'], source_file: 'a.md' }, { id: 'a2', title: '=SUM(1)', content: 'second', concepts: '["z"]' }] : [];
        return Response.json({ documents: docs });
      }
      return new Response('nope', { status: 404 });
    },
  });
  return { url: `http://localhost:${server.port}`, stop: () => server.stop(true) };
}
