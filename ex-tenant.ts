// ex-tenant.ts: which tenant a request is for. A copy of the header rules of core's src/middleware/tenant.ts (X-Oracle-Tenant,
// X-Tenant-ID, X-Org-Id, an API key mapped by ORACLE_TENANT_API_KEYS, the ORACLE_TENANT_TOKENS check). Core keeps the answer in an
// AsyncLocalStorage that a plugin cannot read, so a handler asks with its request. Delete this file for `host.tenant` (#3133).
import { timingSafeEqual } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

export const DEFAULT_TENANT_ID = 'default';
const PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const RESERVED = new Set(['constructor', 'prototype']);
const ID_HEADERS = ['x-oracle-tenant', 'x-tenant-id', 'x-org-id'];
type TokenMap = Record<string, string>;

const safeEqual = (a: string, b: string): boolean => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};
const validId = (id: string): boolean => PATTERN.test(id) && !RESERVED.has(id.toLowerCase());

function tokenMap(raw: string): TokenMap {
  const value = raw.trim();
  if (!value) return {};
  const entries: Array<[string, unknown]> = [];
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('object expected');
      entries.push(...Object.entries(parsed));
    } catch { throw new Error('invalid tenant token config'); }
  } else {
    for (const entry of value.split(',')) { const [tenant, ...rest] = entry.split('='); entries.push([tenant.trim(), rest.join('=').trim()]); }
  }
  const map: TokenMap = {};
  for (const [rawTenant, rawToken] of entries) {
    const tenant = rawTenant.trim();
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!tenant && !token) continue;
    if (!tenant || !token || (tenant !== '*' && !validId(tenant))) throw new Error('invalid tenant token config');
    map[tenant] = token;
  }
  return map;
}

function fromApiKey(headers: Headers): string | undefined {
  const bearer = headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? '';
  const actual = headers.get('x-api-key')?.trim() || bearer;
  if (!actual) return undefined;
  for (const [tenant, expected] of Object.entries(tokenMap(process.env.ORACLE_TENANT_API_KEYS ?? ''))) {
    if (tenant === '*' || !expected || !safeEqual(actual, expected)) continue;
    if (!validId(tenant)) throw new Error('invalid tenant id');
    return tenant;
  }
  return undefined;
}

function fromHeaders(headers: Headers): string | undefined {
  let resolved: string | undefined;
  for (const header of ID_HEADERS) {
    const tenant = headers.get(header)?.trim();
    if (!tenant) continue;
    if (!validId(tenant)) throw new Error('invalid tenant id');
    if (resolved && resolved !== tenant) throw new Error('conflicting tenant headers');
    resolved = tenant;
  }
  return resolved;
}

/** The tenant a request names (undefined: none, so no scoping), or throws core's own messages (core answers those 400). */
export function tenantOf(request: Request | undefined): string | undefined {
  if (!request) return undefined;
  const explicit = fromHeaders(request.headers);
  const keyed = fromApiKey(request.headers);
  if (explicit && keyed && explicit !== keyed) throw new Error('conflicting tenant credentials');
  const tenant = explicit ?? keyed;
  if (tenant) {
    const expected = tokenMap(process.env.ORACLE_TENANT_TOKENS ?? '');
    const need = expected[tenant] ?? expected['*'];
    if (need) {
      const actual = request.headers.get('x-oracle-tenant-token')?.trim() ?? '';
      if (!actual) throw new Error('tenant token required');
      if (!safeEqual(actual, need)) throw new Error('invalid tenant token');
    }
  }
  return tenant;
}

/** Core's tenantIdForWrite: the tenant, else 'default'. */
export const tenantForWrite = (tenant: string | undefined): string => tenant ?? DEFAULT_TENANT_ID;

/** Core's canReadTenantResource: no tenant reads everything; a tenant reads its own. */
export const canRead = (tenant: string | undefined, owner?: string | null): boolean => !tenant || owner === tenant;

/** Core's tenantDataPath: <dir>/tenants/<tenant>/<base> when a tenant is named. */
export function tenantPath(tenant: string | undefined, base: string): string {
  if (!tenant) return base;
  return join(dirname(base), 'tenants', tenant.replace(/[^a-zA-Z0-9._:-]/g, '_'), basename(base));
}
