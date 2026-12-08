// The few helpers of arra's pages/status/envelope.ts this page uses. The v1 API wraps most bodies as `{ success, data }`
// (some also spread the legacy fields at the top level); host.fetchJson already unwraps `data` once, and the model
// functions call unwrapEnvelope too, so an enveloped and an unwrapped body both work.
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function unwrapEnvelope(body: unknown): unknown {
  if (isRecord(body) && typeof body.success === 'boolean' && 'data' in body) return body.data;
  return body;
}

export function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
