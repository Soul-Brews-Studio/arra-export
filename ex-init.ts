// ex-init.ts: lifecycle init. Checks that the table this plugin owns is there; a plugin whose migration did not run answers 503 from the
// loader before any handler is reached, so this only makes a misconfigured database show as `degraded` at boot instead of at the first call.
import { openDb } from './ex-db.ts';

export function init(): { ok: true } {
  const row = openDb().query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'export_jobs'").get();
  if (!row) throw new Error('export_jobs table is missing (the plugin migration did not run)');
  return { ok: true };
}
