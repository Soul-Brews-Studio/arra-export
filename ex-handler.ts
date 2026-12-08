// ex-handler.ts: what every route does before its own work: the tenant of the request (core answers an invalid one 400 before anything
// else), the token / key check (ex-guard.ts), then the route, with an unhandled throw answered the way core answers it. A handler that
// is not wrapped here could be called without a token: every export route goes through `route()`.
import { refusal } from './ex-guard.ts';
import { failure } from './ex-http.ts';
import { tenantOf } from './ex-tenant.ts';

export type Ctx = { request?: Request; body?: unknown; query?: Record<string, unknown>; params?: Record<string, string> };
export type Call = { request: Request; body: unknown; query: Record<string, string>; params: Record<string, string>; tenant?: string };

export function route(run: (call: Call) => Response | Promise<Response>): (ctx: Ctx) => Promise<Response> {
  return async (ctx) => {
    let tenant: string | undefined;
    try { tenant = tenantOf(ctx.request); }
    catch (error) { return Response.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 400 }); }   // core: createTenantFetch
    const refused = refusal(ctx.request);
    if (refused) return refused;
    const request = ctx.request!;
    try {
      return await run({ request, body: ctx.body, query: Object.fromEntries(new URL(request.url).searchParams), params: ctx.params ?? {}, tenant });
    } catch (error) {
      return failure(error, request);
    }
  };
}
