// Shared by the tests: where arra's core is, and the plugin's handlers called the way the loader calls them (unified-loader.ts invoke()).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plugin from '../index.ts';
import { fakeHost } from './host.ts';

export const root = join(import.meta.dir, '..');
export const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));

/** arra's checkout, for the tests that compare against core: ARRA_CORE, else the sibling folder of this repo. */
export const CORE = process.env.ARRA_CORE ?? join(root, '..', 'arra-oracle-v3');
export const hasCore = existsSync(join(CORE, 'src', 'server.ts')) && existsSync(join(CORE, 'node_modules'));
/** Does that checkout still have core's own export routes? Then the parity tests ask it live; without them they replay tests/golden/answers.json. */
export const coreHasExport = hasCore && existsSync(join(CORE, 'src', 'routes', 'export', 'routes.gen.ts'));

import type { Fetch } from './golden.ts';
export type { Fetch };

/** What Elysia hands a route as `body`: parsed JSON or form, the raw text for anything else, undefined when empty. */
async function parseBody(request: Request): Promise<unknown> {
  const text = await request.clone().text();
  if (!text) return undefined;
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('json')) { try { return JSON.parse(text); } catch { return text; } }
  if (type.includes('x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  return text;
}

/** Route lookup the way runtime-routes does it: fixed segments before `:param` ones. */
export function match(method: string, pathname: string): { route: any; params: Record<string, string> } | undefined {
  const parts = pathname.replace(/\/+$/, '').split('/');
  const candidates = manifest.apiRoutes.filter((r: any) => r.methods.includes(method));
  const score = (r: any) => r.path.split('/').filter((s: string) => s.startsWith(':')).length;
  for (const route of [...candidates].sort((a: any, b: any) => score(a) - score(b))) {
    const want = route.path.split('/');
    if (want.length !== parts.length) continue;
    const params: Record<string, string> = {};
    if (want.every((seg: string, i: number) => (seg.startsWith(':') ? ((params[seg.slice(1)] = decodeURIComponent(parts[i])), true) : seg === parts[i]))) return { route, params };
  }
}

/** Call the handler plugin.json names for this method and path, with the context the loader builds (host: tests/host.ts). */
export const call: Fetch = async (path, init = {}) => {
  const method = (init.method ?? 'GET').toUpperCase();
  const url = new URL(path, 'http://local');
  const found = match(method, url.pathname);
  if (!found) return new Response('NOT_FOUND', { status: 404 });
  const request = new Request(url.toString(), { ...init, method });
  // What the loader does for a route declared `rawBody: true`: the exact bytes, no parsed body, the request left unread.
  const raw = method !== 'GET' && found.route.rawBody ? new Uint8Array(await request.clone().arrayBuffer()) : undefined;
  const body = method === 'GET' || raw ? undefined : await parseBody(request);
  const query = Object.fromEntries(url.searchParams);
  const result = await (plugin as any)[found.route.handler]({ source: 'api', plugin: manifest.name, request, body, query, params: found.params, args: body, rawBody: raw, config: manifest.config ?? {}, host: fakeHost(request), signal: new AbortController().signal });
  if (!(result instanceof Response)) throw new Error(`handler ${found.route.handler} returned a ${typeof result}, not a Response`);
  return result;
};

export const post = (body: unknown, headers: Record<string, string> = {}): RequestInit =>
  ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
