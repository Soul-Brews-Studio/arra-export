// Core's answers, recorded once (tests/golden/answers.json) so the parity suite outlives core's copy of the routes. RECORD_GOLDEN=1 runs
// the suite against a checkout of arra that still has src/routes/export/ and writes the file; every other run replays it.
//
// What is recorded is what a test sees of an answer (status, content type, disposition, the body with ids and clocks masked; the
// bytes of a ZIP unmasked), keyed by the request: method, path with ids masked, body, headers and the auth/tenant env vars. The same
// key can be asked more than once in a file (the history list before and after a write), so an answer is the n-th one for its key,
// in the order the tests ran. Polling for a job to finish is not recorded (its length varies): `paused` and `settle` in flow.ts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Fetch = (path: string, init?: RequestInit) => Promise<Response>;
export const FILE = join(import.meta.dir, 'golden', 'answers.json');
export const RECORD = process.env.RECORD_GOLDEN === '1';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
/** Core's 422 message carries TypeBox's long `errors` array; the plugin does not reproduce it (README). Drop it. */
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
/** The fields that differ between two runs of the same code: ids, clocks, timings, the temp folder and the port of a test server. */
const TMP = /[^\s"'\\]*arra-export-[a-z]+-[A-Za-z0-9]+/g;   // a test's temp folder
export const steady = (raw: string): string => withoutTypeboxErrors(raw).replace(UUID, '<uuid>').replace(ISO, '<time>').replace(TMP, '<tmp>').replace(/localhost(:|%3A)\d+/g, 'localhost$1<port>')
  .replace(/"latencyMs":\d+/g, '"latencyMs":0').replace(/"timestamp":\d{13}/g, '"timestamp":0');

type Answer = { status: number; type: string | null; disposition: string | null; headers?: Record<string, string>; text?: string; b64?: string };
type Book = Record<string, Record<string, Answer[]>>;   // world -> request key -> answers in the order asked
const EXTRA = ['x-export-job-id', 'x-export-collections'];
const ENV = ['ARRA_API_TOKEN', 'ARRA_API_KEY', 'ORACLE_TENANT_TOKENS', 'ORACLE_TENANT_API_KEYS'];

/** While true nothing is recorded or replayed (a poll loop). */
export const state = { paused: false };

export function keyOf(path: string, init: RequestInit = {}): string {
  const headers = Object.entries(Object.fromEntries(new Headers(init.headers))).sort(([a], [b]) => a.localeCompare(b));
  const body = init.body === undefined ? '' : typeof init.body === 'string' ? init.body : '<form>';
  return steady([init.method ?? 'GET', path, body, JSON.stringify(headers), JSON.stringify(ENV.map((name) => process.env[name] ?? ''))].join(' | '));
}

async function toAnswer(res: Response): Promise<Answer> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  const type = res.headers.get('content-type');
  const headers = Object.fromEntries(EXTRA.flatMap((name) => (res.headers.has(name) ? [[name, steady(res.headers.get(name)!)]] : [])));
  const disposition = res.headers.get('content-disposition');
  const base = { status: res.status, type, disposition: disposition === null ? null : steady(disposition), ...(Object.keys(headers).length ? { headers } : {}) };
  return type?.includes('zip') ? { ...base, b64: Buffer.from(bytes).toString('base64') } : { ...base, text: steady(new TextDecoder().decode(bytes)) };
}

function toResponse(a: Answer): Response {
  const headers: Record<string, string> = { ...(a.headers ?? {}) };
  if (a.type) headers['content-type'] = a.type;
  if (a.disposition) headers['content-disposition'] = a.disposition;
  return new Response(a.b64 !== undefined ? Buffer.from(a.b64, 'base64') : a.text, { status: a.status, headers });
}

const read = (): Book => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) as Book : {});

export class Golden {
  private seen = new Map<string, number>();
  private mine: Record<string, Answer[]> = {};
  constructor(readonly world: string) {}

  /** Core's live app, recording what it answers (RECORD_GOLDEN=1). */
  record(live: Fetch): Fetch {
    return async (path, init) => {
      const res = await live(path, init);
      if (state.paused) return res;
      const key = keyOf(path, init);
      (this.mine[key] ??= []).push(await toAnswer(res.clone() as Response));
      return res;
    };
  }

  /** What core answered, replayed in the order it was asked. */
  replay(): Fetch & { replay: true } {
    const world = read()[this.world];
    const fetch: Fetch = async (path, init) => {
      const key = keyOf(path, init);
      const list = world?.[key];
      if (!list) throw new Error(`no recorded answer of core's for [${this.world}] ${key} (record again: RECORD_GOLDEN=1 against an arra that still has src/routes/export and SDK 0.2.3: README, Development)`);
      const n = this.seen.get(key) ?? 0;
      this.seen.set(key, n + 1);
      return toResponse(list[Math.min(n, list.length - 1)]!);
    };
    return Object.assign(fetch, { replay: true as const });
  }

  save(): void {
    if (!RECORD || Object.keys(this.mine).length === 0) return;
    const book = read();
    book[this.world] = this.mine;
    const worlds = Object.entries(book).sort(([x], [y]) => x.localeCompare(y)).map(([world, keys]) =>
      `${JSON.stringify(world)}: {\n${Object.entries(keys).map(([key, answers]) => `${JSON.stringify(key)}: ${JSON.stringify(answers)}`).join(',\n')}\n}`);
    writeFileSync(FILE, `{\n${worlds.join(',\n')}\n}\n`);   // one request per line: a diff shows which answer changed
  }
}
