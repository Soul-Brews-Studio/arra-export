// Same request to core (the real app, or its recorded answers: tests/golden.ts) and to this plugin's handler, then the two answers side by side.
import { expect } from 'bun:test';
import { steady } from './golden.ts';
import { call, type Fetch } from './helpers.ts';

export { steady };

export type Answer = { status: number; type: string | null; disposition: string | null; text: string; bytes: Uint8Array };
async function answer(res: Response): Promise<Answer> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), text: new TextDecoder().decode(bytes), bytes };
}

/** Core first, then the plugin (direct handler call unless `opts.plugin`), on the same database. Asserts status, content type, disposition and body (steady fields masked). */
export async function both(core: Fetch, path: string, init?: RequestInit, opts: { binary?: boolean; mask?: boolean; plugin?: Fetch } = {}): Promise<{ core: Answer; plugin: Answer }> {
  const a = await answer(await core(path, init));
  const b = await answer(await (opts.plugin ?? call)(path, init));
  const label = `${init?.method ?? 'GET'} ${path}`;
  expect([label, b.status]).toEqual([label, a.status]);
  expect([label, b.type]).toEqual([label, a.type]);
  expect([label, b.disposition]).toEqual([label, a.disposition]);
  if (opts.binary && a.status === 200) expect(Array.from(b.bytes)).toEqual(Array.from(a.bytes));
  else expect([label, opts.mask === false ? b.text : steady(b.text)]).toEqual([label, opts.mask === false ? a.text : steady(a.text)]);
  return { core: a, plugin: b };
}
