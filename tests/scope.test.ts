// ex-scope.ts: the two pure tenant rules the plugin keeps (which tenant a request is for is ctx.host.tenant's: core's fetch layer, covered
// against core's answers in parity-tenant.test.ts and wire.test.ts).
import { describe, expect, test } from 'bun:test';
import { canRead, tenantPath } from '../ex-scope.ts';

describe('ex-scope', () => {
  test('read rule: no tenant reads everything, a tenant reads its own', () => {
    expect([canRead(undefined, 'a'), canRead('a', 'a'), canRead('b', 'a'), canRead('a', null)]).toEqual([true, true, false, false]);
  });
  test('tenant folder: <dir>/tenants/<tenant>/<base>, the id made safe', () => {
    expect(tenantPath(undefined, '/d/exports')).toBe('/d/exports');
    expect(tenantPath('a/b', '/d/exports')).toBe('/d/tenants/a_b/exports');
  });
});
