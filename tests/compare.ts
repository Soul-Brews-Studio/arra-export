// Same request to core (the real app, export extension on) and to this plugin's handler, then the two answers side by side.
import { expect } from 'bun:test';
import { call, type Fetch } from './helpers.ts';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
/** Core's 422 message carries TypeBox's long `errors` array; the plugin does not reproduce it (KNOWN GAP, README). Drop it from both. */
function withoutTypeboxErrors(text: string): string {
  try {
    const envelope = JSON.parse(text);
    if (envelope?.code !== 422 || typeof envelope.details?.message !== 'string') return text;
    const message = JSON.parse(envelope.details.message);
    delete message.errors;
    envelope.details.message = JSON.stringify(message, null, 2);
    return JSON.stringify(envelope);
  } catch { return text; }
}

/** The fields that differ between two runs of the same code: ids, clocks, timings. */
export const steady = (raw: string): string => withoutTypeboxErrors(raw).replace(UUID, '<uuid>').replace(ISO, '<time>').replace(/"latencyMs":\d+/g, '"latencyMs":0').replace(/"timestamp":\d{13}/g, '"timestamp":0');

export type Answer = { status: number; type: string | null; disposition: string | null; text: string; bytes: Uint8Array };
async function answer(res: Response): Promise<Answer> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), text: new TextDecoder().decode(bytes), bytes };
}

/** Core first, then the plugin, on the same database. Asserts status, content type, disposition and body (steady fields masked). */
export async function both(core: Fetch, path: string, init?: RequestInit, opts: { binary?: boolean; mask?: boolean } = {}): Promise<{ core: Answer; plugin: Answer }> {
  const a = await answer(await core(path, init));
  const b = await answer(await call(path, init));
  const label = `${init?.method ?? 'GET'} ${path}`;
  expect([label, b.status]).toEqual([label, a.status]);
  expect([label, b.type]).toEqual([label, a.type]);
  expect([label, b.disposition]).toEqual([label, a.disposition]);
  if (opts.binary && a.status === 200) expect(Array.from(b.bytes)).toEqual(Array.from(a.bytes));
  else expect([label, opts.mask === false ? b.text : steady(b.text)]).toEqual([label, opts.mask === false ? a.text : steady(a.text)]);
  return { core: a, plugin: b };
}
