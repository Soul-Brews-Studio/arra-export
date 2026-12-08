// The API key / token check, made again inside the plugin (a copy of arra-federation's fed-guard.ts, which copies core's rules).
//
// Why it is here: arra checks ARRA_API_TOKEN and ARRA_API_KEY in Elysia onBeforeHandle hooks of the main app
// (src/middleware/auth.ts, src/server/api-token-auth.ts). A plugin route is answered earlier, in an onRequest hook
// (src/plugins/runtime-routes.ts), so those hooks never run for it (#3152 fixes that in the host; measured in
// tests/auth.test.ts). The export routes write files and rows and test-connection opens a database path from the body, so
// every route refuses on its own and never relies on the host. The rules copy core's, one for one:
//   ARRA_API_KEY    -> 401 api_key_auth_required   (api-key-auth, checked first)
//   ARRA_API_TOKEN  -> 401 api_auth_required       (api-token)
// With neither set the plugin lets everything through, exactly as core does. Delete this file when #3152 has landed.
import { timingSafeEqual } from 'node:crypto';

const safeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function keyRefusal(request: Request): Response | null {
  const key = process.env.ARRA_API_KEY?.trim() ?? '';
  if (!key) return null;
  const header = request.headers.get('authorization')?.trim() ?? '';
  const token = header.match(/^Bearer\s+([^\s,]+)\s*$/i)?.[1] ?? '';
  if (token && safeEqual(token, key)) return null;
  const reason = header ? 'invalid' : 'missing';
  return json({
    success: false, error: 'api_key_auth_required', code: 401,
    details: { reason, message: reason === 'missing' ? 'Authorization: Bearer token required' : 'Invalid API key' },
  }, 401);
}

function tokenRefusal(request: Request): Response | null {
  const configured = process.env.ARRA_API_TOKEN?.trim() ?? '';
  if (!configured) return null;
  const bearer = (request.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer && safeEqual(bearer, configured)) return null;
  return json({ success: false, error: 'api_auth_required', code: 401, details: { message: 'ARRA API token required' } }, 401);
}

/** A 401 Response when the request lacks the key or token the server is configured with; null when it may go on. */
export function refusal(request: Request | undefined): Response | null {
  // No request object means the loader did not give one: refuse rather than guess (a route always has one).
  if (!request) return json({ success: false, error: 'api_auth_required', code: 401, details: { message: 'ARRA API token required' } }, 401);
  return keyRefusal(request) ?? tokenRefusal(request);
}
