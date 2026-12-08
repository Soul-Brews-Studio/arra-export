// ex-handler.ts: what every route does around its own work: the tenant of the request from `ctx.host.tenant` (core's fetch layer has
// already checked the headers and answered a bad tenant 400; the token check is core's too, #3152, so a plugin route is refused 401
// before a handler runs), the database and vector port of this call (ex-host.ts), and an unhandled throw answered the way core answers it.
import { envOf, type Env } from './ex-host.ts';
import { failure } from './ex-http.ts';
import type { PluginHandlerContext } from './plugin-sdk.d.ts';

export type Ctx = Pick<PluginHandlerContext, 'request' | 'host' | 'rawBody'> & { body?: unknown; query?: Record<string, unknown>; params?: Record<string, unknown> };
/** `tenant`: the request's tenant, undefined when it names none (reads are then not narrowed). `writeTenant`: the one a row is written under. */
export type Call = { request: Request; body: unknown; rawBody?: Uint8Array; query: Record<string, string>; params: Record<string, string>; tenant?: string; writeTenant: string; env: Env };

export function route(run: (call: Call) => Response | Promise<Response>): (ctx: Ctx) => Promise<Response> {
  return async (ctx) => {
    const request = ctx.request!;
    try {
      const tenant = ctx.host.tenant?.current();
      const writeTenant = ctx.host.tenant?.id() ?? 'default';
      return await run({ request, body: ctx.body, rawBody: ctx.rawBody, query: Object.fromEntries(new URL(request.url).searchParams), params: (ctx.params ?? {}) as Record<string, string>, tenant, writeTenant, env: envOf(ctx.host, request) });
    } catch (error) {
      return failure(error, request);
    }
  };
}
