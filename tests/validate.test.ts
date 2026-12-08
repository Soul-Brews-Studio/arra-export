// The 422 answers: what Elysia's schemas make of a bad body or query in core, and ex-validate.ts here. Status, envelope, property,
// message, summary, expected and found are equal; the long `errors` array of TypeBox's records is dropped on both sides (README, KNOWN GAP).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { buildWorld, type World } from './core-app.ts';
import { both } from './compare.ts';
import { hasCore, post } from './helpers.ts';
import { SCHEMAS, validate } from '../ex-validate.ts';

let w: World;
beforeAll(async () => { if (hasCore) w = await buildWorld('validate'); });
afterAll(() => w?.cleanup());

const ROUTES: Array<[path: string, bodies: unknown[]]> = [
  ['/api/export', [{ format: 'x' }, { source: 5 }, { collection: '' }, { collection: 5 }, { format: 5 }, { format: 'json', source: 'nope', collection: 'c' }, { format: ['json'] }]],
  ['/api/export/batch', [{}, { format: 'json' }, { collections: ['a'] }, { collections: 'a', format: 'json' }, { collections: [1], format: 'json' }, { collections: [], format: 'json' },
    { collections: ['a'], format: 'nope' }, { collections: ['a'], format: 5 }, { collections: ['a'], format: 'json', includeGraph: 'x' }, { collections: ['ok', 7], format: 'csv' }, [1], { collections: null, format: null }]],
  ['/api/export/run', [{}, { collection: 'c' }, { format: 'json' }, { collection: '', format: 'json' }, { collection: 'c', format: '' }, { collection: 'c', format: 5 },
    { collection: 'c', format: 'json', status: '' }, { collection: 'c', format: 'json', status: 5 }, { collection: 'c', format: 'json', oracleV2Url: '' }, { collection: 'c', format: 'json', baseUrl: 7 }]],
  ['/api/export/app/run', [{}, { collection: 5 }, { collection: 'a', format: 5 }, { collection: 'a', includeGraph: 'x' }, { collection: 'a', includeGraph: 1 }, { collection: null }]],
  ['/api/export/test-connection', [{ dbPath: 5 }, { dbPath: null }, { dbPath: [] }]],
];
const QUERIES = ['/api/export/app', '/api/export/app?format=csv', '/api/export/app?collection=a&includeGraph=&includeMetadata=', '/api/export/oracle-v2/collections?baseUrl=', '/api/export/oracle-v2/collections?oracleV2Url=&baseUrl=x'];

describe.skipIf(!hasCore)('the 422 answer equals core\'s', () => {
  for (const [path, bodies] of ROUTES) bodies.forEach((body, i) => test(`POST ${path} #${i} ${JSON.stringify(body)}`, async () => {
    const { plugin } = await both(w.core, path, post(body));
    expect(plugin.status).toBe(422);
  }));
  for (const path of QUERIES) test(`GET ${path}`, async () => { await both(w.core, path); });
});

describe('validate()', () => {
  test('a passing body returns null; an optional whole body may be anything', () => {
    expect(validate(SCHEMAS.batch, { collections: ['a'], format: 'json' })).toBeNull();
    expect(validate(SCHEMAS.jobCreate, 'free text')).toBeNull();
    expect(validate(SCHEMAS.jobCreate, [1])).toBeNull();
    expect(validate(SCHEMAS.testConnection, undefined)).toBeNull();
  });
  test('a refusal is a 422 in core\'s envelope with the request id echoed', async () => {
    const res = validate(SCHEMAS.appRun, {}, new Request('http://local/x', { headers: { 'x-request-id': 'rid-1' } }))!;
    expect(res.status).toBe(422);
    expect(res.headers.get('x-request-id')).toBe('rid-1');
    const body = await res.json() as any;
    expect(body).toMatchObject({ success: false, error: 'Unprocessable Entity', code: 422, details: { correlationId: 'rid-1' } });
    expect(JSON.parse(body.details.message)).toMatchObject({ type: 'validation', on: 'body', property: '/collection', summary: "Expected property 'collection' to be string but found: undefined" });
  });
});
