// ex-stats.ts: GET /api/export/stats (copy of src/routes/export/stats.ts). Rows and export size are computed inside SQLite, one
// aggregate per table, on the count worker, and kept 10 minutes (see ex-count.ts). The byte count is what JSON.stringify gives for the
// rows drizzle returns: keys are the property names, text and numbers json_quote()d, JSON columns minified, booleans true/false,
// timestamps an ISO string.
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { exportSizeOf } from './ex-count.ts';
import { dataDir, type Sql } from './ex-db.ts';
import { quote, TABLES, type ColType, type TableMeta } from './ex-tables.ts';

function jsonBytesSql(ident: string, type: ColType): string {
  if (type === 'bool') return `CASE WHEN ${ident} IS NULL OR ${ident} THEN 4 ELSE 5 END`;
  if (type === 'ts' || type === 'tsms') return `CASE WHEN ${ident} IS NULL THEN 4 ELSE 26 END`;
  if (type === 'json') return `CASE WHEN json_valid(${ident}) THEN length(CAST(json(${ident}) AS BLOB)) ELSE length(CAST(json_quote(${ident}) AS BLOB)) END`;
  return `length(CAST(json_quote(${ident}) AS BLOB))`;
}

/** SELECT count(*) AS n, sum(<JSON bytes of the row>) AS bytes FROM <table>. */
export function exportSizeQuery(table: TableMeta): string {
  const parts = table.columns.map(([key, name, type]) => `${JSON.stringify(key).length + 1} + ${jsonBytesSql(quote(name), type)}`);
  const perRow = `2 + ${Math.max(0, table.columns.length - 1)} + ${parts.join(' + ') || '0'}`;
  return `SELECT count(*) AS n, COALESCE(sum(${perRow}), 0) AS bytes FROM ${quote(table.name)}`;
}

export function formatExportSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Math.max(0, bytes);
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) { value /= 1024; unitIndex += 1; }
  const rounded = unitIndex === 0 ? String(Math.round(value)) : value >= 10 ? value.toFixed(0) : value.toFixed(1);
  return `${rounded} ${units[unitIndex]}`;
}

async function newestFileMtime(dir: string): Promise<Date | undefined> {
  let latest: Date | undefined;
  async function visit(current: string): Promise<void> {
    let entries;
    try { entries = await readdir(current, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { await visit(full); continue; }
      if (!entry.isFile()) continue;
      const info = await stat(full);
      if (!latest || info.mtime > latest) latest = info.mtime;
    }
  }
  await visit(dir);
  return latest;
}

export async function buildExportStats(sql: Sql, exportDir = path.join(dataDir(), 'export-app')) {
  const { rows: totalDocs, bytes } = await exportSizeOf(sql, TABLES.map(exportSizeQuery));
  const lastExport = await newestFileMtime(exportDir);
  return { collections: TABLES.length, totalDocs, totalSize: formatExportSize(bytes), ...(lastExport ? { lastExport } : {}) };
}
