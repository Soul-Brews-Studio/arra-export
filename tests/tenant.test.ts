// ex-tenant.ts and ex-guard.ts without arra: the header rules and the token rules, case by case (the comparison with core is in
// parity-tenant.test.ts and auth.test.ts).
import { afterEach, describe, expect, test } from 'bun:test';
import { refusal } from '../ex-guard.ts';
import { canRead, tenantForWrite, tenantOf, tenantPath } from '../ex-tenant.ts';

const req = (headers: Record<string, string>) => new Request('http://local/x', { headers });
afterEach(() => { for (const k of ['ORACLE_TENANT_TOKENS', 'ORACLE_TENANT_API_KEYS', 'ARRA_API_TOKEN', 'ARRA_API_KEY']) delete process.env[k]; });

describe('tenantOf', () => {
  test('none, one header, three header names, the same name twice', () => {
    expect(tenantOf(undefined)).toBeUndefined();
    expect(tenantOf(req({}))).toBeUndefined();
    expect(tenantOf(req({ 'x-oracle-tenant': 'acme' }))).toBe('acme');
    expect(tenantOf(req({ 'x-tenant-id': 'acme' }))).toBe('acme');
    expect(tenantOf(req({ 'x-org-id': 'acme' }))).toBe('acme');
    expect(tenantOf(req({ 'x-oracle-tenant': 'acme', 'x-org-id': 'acme' }))).toBe('acme');
  });
  test('an invalid id, reserved words and two different names throw core\'s messages', () => {
    expect(() => tenantOf(req({ 'x-oracle-tenant': 'bad id' }))).toThrow('invalid tenant id');
    expect(() => tenantOf(req({ 'x-oracle-tenant': 'constructor' }))).toThrow('invalid tenant id');
    expect(() => tenantOf(req({ 'x-oracle-tenant': 'a', 'x-tenant-id': 'b' }))).toThrow('conflicting tenant headers');
  });
  test('ORACLE_TENANT_TOKENS: required, wrong, right, the * token, a bad config', () => {
    process.env.ORACLE_TENANT_TOKENS = 'acme=s1,*=any';
    expect(() => tenantOf(req({ 'x-oracle-tenant': 'acme' }))).toThrow('tenant token required');
    expect(() => tenantOf(req({ 'x-oracle-tenant': 'acme', 'x-oracle-tenant-token': 'no' }))).toThrow('invalid tenant token');
    expect(tenantOf(req({ 'x-oracle-tenant': 'acme', 'x-oracle-tenant-token': 's1' }))).toBe('acme');
    expect(tenantOf(req({ 'x-oracle-tenant': 'zeta', 'x-oracle-tenant-token': 'any' }))).toBe('zeta');
    process.env.ORACLE_TENANT_TOKENS = '{"acme":';
    expect(() => tenantOf(req({ 'x-oracle-tenant': 'acme' }))).toThrow('invalid tenant token config');
  });
  test('ORACLE_TENANT_API_KEYS: the key names the tenant; a different explicit tenant conflicts', () => {
    process.env.ORACLE_TENANT_API_KEYS = '{"acme":"key-1"}';
    expect(tenantOf(req({ 'x-api-key': 'key-1' }))).toBe('acme');
    expect(tenantOf(req({ authorization: 'Bearer key-1' }))).toBe('acme');
    expect(tenantOf(req({ 'x-api-key': 'other' }))).toBeUndefined();
    expect(() => tenantOf(req({ 'x-api-key': 'key-1', 'x-oracle-tenant': 'zeta' }))).toThrow('conflicting tenant credentials');
  });
  test('the small helpers: write default, read rule, tenant folder', () => {
    expect([tenantForWrite(undefined), tenantForWrite('a')]).toEqual(['default', 'a']);
    expect([canRead(undefined, 'a'), canRead('a', 'a'), canRead('b', 'a'), canRead('a', null)]).toEqual([true, true, false, false]);
    expect(tenantPath(undefined, '/d/exports')).toBe('/d/exports');
    expect(tenantPath('a/b', '/d/exports')).toBe('/d/tenants/a_b/exports');
  });
});

describe('refusal', () => {
  test('nothing configured: everything goes through; no request object: refused', () => {
    expect(refusal(req({}))).toBeNull();
    expect(refusal(undefined)?.status).toBe(401);
  });
  test('token: missing, wrong and right; the key is checked first', async () => {
    process.env.ARRA_API_TOKEN = 'tok';
    expect(refusal(req({}))?.status).toBe(401);
    expect(refusal(req({ authorization: 'Bearer nope' }))?.status).toBe(401);
    expect(refusal(req({ authorization: 'Bearer tok' }))).toBeNull();
    process.env.ARRA_API_KEY = 'key';
    expect(((await refusal(req({ authorization: 'Bearer tok' }))!.json()) as any).error).toBe('api_key_auth_required');
  });
});
