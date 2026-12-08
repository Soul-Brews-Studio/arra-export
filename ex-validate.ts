// ex-validate.ts: the body / query checks Elysia's TypeBox schemas make for these routes in core (src/routes/export/*.ts `body:` and
// `query:`). A plugin route has no schema, so the same rules live here and a refusal answers 422 in core's envelope with the same
// property, message and summary. Not reproduced: the long `errors` array of TypeBox's internal records (and the Elysia 400 for a
// body that is not valid JSON, which the host answers before a handler runs). Observed order (tests/validate.test.ts compares with
// core): a missing union property is reported first, then the other fields in schema order.
import { EXPORT_FORMATS, EXPORT_SOURCES } from './ex-model.ts';

type Kind =
  | { is: 'string'; min?: number }
  | { is: 'boolean' }
  | { is: 'union'; values: readonly string[] }
  | { is: 'array'; min: number };
type Field = [name: string, kind: Kind, required: boolean];
export type Schema = { on: 'body' | 'query'; fields: Field[]; expected: Record<string, unknown>; optionalWhole?: boolean };

const str = (min?: number): Kind => ({ is: 'string', min });
const BATCH_FORMATS = ['json', 'jsonl', 'csv', 'markdown'] as const;
const FORMAT_EXPECTED = { collection: ' ', format: ' ' };

export const SCHEMAS = {
  jobCreate: { on: 'body', optionalWhole: true, expected: {}, fields: [['format', { is: 'union', values: EXPORT_FORMATS }, false], ['source', { is: 'union', values: EXPORT_SOURCES }, false], ['collection', str(1), false]] },
  batch: { on: 'body', expected: { collections: [''], format: 'json' }, fields: [['collections', { is: 'array', min: 1 }, true], ['format', { is: 'union', values: BATCH_FORMATS }, true], ['includeGraph', { is: 'boolean' }, false]] },
  historyRun: { on: 'body', expected: FORMAT_EXPECTED, fields: [['collection', str(1), true], ['format', str(1), true], ['status', str(1), false], ['oracleV2Url', str(1), false], ['baseUrl', str(1), false]] },
  appRun: { on: 'body', expected: { collection: '' }, fields: [['collection', str(), true], ['format', str(), false], ['includeGraph', { is: 'boolean' }, false]] },
  appExport: { on: 'query', expected: { collection: '' }, fields: [['collection', str(), true], ['format', str(), false], ['includeGraph', str(), false], ['includeMetadata', str(), false]] },
  testConnection: { on: 'body', optionalWhole: true, expected: {}, fields: [['dbPath', str(), false]] },
  v2Collections: { on: 'query', expected: {}, fields: [['baseUrl', str(1), false], ['oracleV2Url', str(1), false]] },
} satisfies Record<string, Schema>;

type Refusal = { property: string; message: string; summary: string };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const wrongString = (path: string, label: string, v: unknown): Refusal => ({ property: path, message: 'Expected string', summary: `Expected property '${label}' to be string but found: ${String(v)}` });

function check(name: string, kind: Kind, value: unknown): Refusal | null {
  const path = `/${name}`;
  if (kind.is === 'string') {
    if (typeof value !== 'string') return wrongString(path, name, value);
    if (kind.min && value.length < kind.min) return { property: path, message: `Expected string length greater or equal to ${kind.min}`, summary: `Expected string length greater or equal to ${kind.min}` };
  } else if (kind.is === 'boolean') {
    if (typeof value !== 'boolean') return { property: path, message: 'Expected boolean', summary: 'Expected boolean' };
  } else if (kind.is === 'union') {
    return null;
  } else if (!Array.isArray(value)) {
    return { property: path, message: 'Expected array', summary: 'Expected array' };
  } else {
    if (value.length < kind.min) return { property: path, message: `Expected array length to be greater or equal to ${kind.min}`, summary: `Expected array length to be greater or equal to ${kind.min}` };
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return wrongString(`${path}/${i}`, `${name}.${i}`, value[i]);
  }
  return null;
}

function first(schema: Schema, value: Record<string, unknown>): Refusal | null {
  for (const [name, kind, required] of schema.fields) {
    if (kind.is === 'union' && required && value[name] === undefined) return { property: `/${name}`, message: 'Expected required property', summary: `Property '${name}' is missing` };
  }
  for (const [name, kind, required] of schema.fields) {
    const v = value[name];
    if (v === undefined && !required) continue;
    if (kind.is === 'union') {
      if (typeof v !== 'string' || !kind.values.includes(v)) return { property: `/${name}`, message: 'Expected union value', summary: `Property '${name}' should be one of: ${kind.values.map(() => "'string'").join(', ')}` };
      continue;
    }
    const bad = check(name, kind, v);
    if (bad) return bad;
  }
  return null;
}

/** null when `value` (the route's body or query) passes the schema; else the 422 Response in core's envelope. */
export function validate(schema: Schema, value: unknown, request?: Request): Response | null {
  if (schema.optionalWhole && !isObject(value)) return null;
  const object = isObject(value) ? value : {};
  const refusal = first(schema, object);
  if (!refusal) return null;
  const found = Object.fromEntries(schema.fields.filter(([name]) => name in object).map(([name]) => [name, object[name]]));
  const message = JSON.stringify({ type: 'validation', on: schema.on, ...refusal, expected: schema.expected, found }, null, 2);
  const correlationId = request?.headers.get('x-request-id') ?? request?.headers.get('x-correlation-id') ?? crypto.randomUUID();
  const body = { success: false, error: 'Unprocessable Entity', code: 422, details: { message, correlationId } };
  return new Response(JSON.stringify(body), { status: 422, headers: { 'content-type': 'application/json', 'x-request-id': correlationId, 'x-correlation-id': correlationId } });
}
