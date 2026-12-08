// ex-http.ts: answers shaped like the ones core's server makes. A plugin route does not run core's response-format middleware
// (src/middleware/response-format.ts) or its error middleware, so the plugin says it itself. `reply` is for the plain objects a core
// route returns; a core route that returns a Response (downloads, the zip, the SSE stream) is answered with the Response as is.
type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Response) && !(value instanceof Uint8Array);

function errorText(payload: Plain): string {
  const { error, message } = payload;
  if (typeof error === 'string') return error;
  if (error != null) return String(error);
  return typeof message === 'string' ? message : 'Request failed';
}

/** What core's response-format middleware makes of a returned value (copy of standardizeJsonResponse). */
export function standardize(body: unknown, status: number): unknown {
  const success = status < 400;
  if (Array.isArray(body)) return { success, data: body, ...(success ? {} : { error: 'Request failed' }) };
  if (!isPlain(body)) return { success, data: body };
  if (typeof body.success === 'boolean') return body;
  if (!success || typeof body.error === 'string') return { success: false, error: errorText(body), ...body };
  return { success: true, data: body, ...body };
}

export const rawJson = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** A plain object core returns with `set.status = status`. */
export const reply = (body: unknown, status = 200): Response => rawJson(standardize(body, status), status);

/** An unhandled throw, as core's error middleware answers it (without the correlation id of core's request). */
export function failure(error: unknown, request?: Request): Response {
  const correlationId = request?.headers.get('x-request-id') ?? request?.headers.get('x-correlation-id') ?? crypto.randomUUID();
  const message = error instanceof Error ? error.message : String(error);
  return rawJson({ success: false, error: 'Internal Server Error', code: 500, details: { message, correlationId } }, 500, { 'x-request-id': correlationId, 'x-correlation-id': correlationId });
}
