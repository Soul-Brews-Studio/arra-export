// ex-scope.ts: the tenant rules that stay in the plugin. Which tenant a request is for is the host's (`ctx.host.tenant`: core's fetch
// layer has already read and checked the headers, tokens and API keys, and answered a bad one 400 before any route). What is left is
// pure: who may read a row, and the folder a tenant's files go to. A job outlives its request, so its folder is made from the tenant
// the job was created with, not from whichever tenant is active when the file is written.
import { basename, dirname, join } from 'node:path';

/** Core's canReadTenantResource: no tenant reads everything; a tenant reads its own. */
export const canRead = (tenant: string | undefined, owner?: string | null): boolean => !tenant || owner === tenant;

/** Core's tenantDataPath: <dir>/tenants/<tenant>/<base> when a tenant is named. */
export function tenantPath(tenant: string | undefined, base: string): string {
  if (!tenant) return base;
  return join(dirname(base), 'tenants', tenant.replace(/[^a-zA-Z0-9._:-]/g, '_'), basename(base));
}
