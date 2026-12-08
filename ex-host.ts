// ex-host.ts: what one handler call is given to work with, made once from `ctx.host`: the database (as `Sql` for reads, `HostDb` for the
// rows of export_jobs) and the vector port. A job keeps the Env it was created with, so it can read the database and ask for a dump
// after the request has been answered.
import type { HostDb, PluginHost } from './plugin-sdk.d.ts';
import { sqlOf, type Sql } from './ex-db.ts';
import { vectorOf, type VectorPort } from './ex-vector.ts';

export interface Env { sql: Sql; db: HostDb; vector: VectorPort }

export function envOf(host: PluginHost, request?: Request): Env {
  if (!host.db) throw new Error('export needs host.db: plugin.json host.needs');
  return { sql: sqlOf(host.db), db: host.db, vector: vectorOf(host, request) };
}
