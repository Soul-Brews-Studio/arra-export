// ex-handlers-app.ts: the Export page's routes: GET /api/export/app, /app/collections, POST /app/run, GET /app/download/:jobId.
// Copies of app-export / app-collections / app-run / app-job-download.ts.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  APP_EXPORT_FORMATS, appJobs, attachGraph, collectRows, extensionFor, formatRows, GRAPH_COLLECTION, isExportFormat, mimeType, safeName, TABLES, truthy,
  type ExportFormat, type ExportJob,
} from './ex-app.ts';
import { tableRowCounts } from './ex-count.ts';
import { dataDir, type Sql } from './ex-db.ts';
import { route } from './ex-handler.ts';
import { recordExportHistory } from './ex-history.ts';
import { reply } from './ex-http.ts';
import { rememberExportProgress } from './ex-progress.ts';
import { countQuery, findTable } from './ex-tables.ts';
import { canRead, tenantPath } from './ex-scope.ts';
import { SCHEMAS, validate } from './ex-validate.ts';

const invalidFormat = (format: unknown) => reply({ error: 'Invalid format', format, formats: APP_EXPORT_FORMATS }, 400);
const unknownCollection = (name: string) => reply({ error: `Unknown export collection: ${name}` }, 404);

export const appExport = route(async ({ query, request, tenant, env }) => {
  const invalid = validate(SCHEMAS.appExport, query, request);
  if (invalid) return invalid;
  const format = query.format ?? 'json';
  if (!isExportFormat(format)) return invalidFormat(format);
  if (query.collection !== GRAPH_COLLECTION && !findTable(query.collection)) return unknownCollection(query.collection);

  const includeGraph = truthy(query.includeGraph);
  const { rows, relationships, isGraph } = await collectRows(env.sql, query.collection, includeGraph, tenant);
  if (!isGraph && rows.length === 0) return reply({ error: 'Collection is empty', collection: query.collection }, 404);

  const base = formatRows(query.collection, rows, format);
  const content = !isGraph && includeGraph ? attachGraph(base, format, relationships) : base;
  const filename = `${safeName(query.collection)}.${extensionFor(format)}`;
  return new Response(content, { headers: { 'Content-Type': mimeType(format), 'Content-Disposition': `attachment; filename="${filename}"` } });
});

/** Counts per table, but never wait more than `ms` for a cold count: the answer then says `counting: true`. */
async function countsWithin(sql: Sql, tenant: string | undefined, ms: number): Promise<Record<string, number> | undefined> {
  const counting = tableRowCounts(sql, TABLES.map((table) => [table.name, countQuery(table, tenant)]));
  return Promise.race([counting.catch(() => undefined), Bun.sleep(ms).then(() => undefined)]);
}

export const appCollections = route(async ({ tenant, env }) => {
  const counts = await countsWithin(env.sql, tenant, 2_000);
  const collections = TABLES.map((table) => ({ name: table.name, rowCount: counts ? counts[table.name] ?? 0 : null }));
  return reply({ collections, ...(counts ? {} : { counting: true }), formats: APP_EXPORT_FORMATS, graph: { collection: GRAPH_COLLECTION } });
});

export const appRun = route(async ({ body, request, tenant, env }) => {
  const invalid = validate(SCHEMAS.appRun, body, request);
  if (invalid) return invalid;
  const input = body as { collection: string; format?: string; includeGraph?: boolean };
  const format = input.format ?? 'json';
  if (!isExportFormat(format)) return invalidFormat(format);
  if (input.collection !== GRAPH_COLLECTION && !findTable(input.collection)) return unknownCollection(input.collection);

  const { rows, relationships, isGraph } = await collectRows(env.sql, input.collection, Boolean(input.includeGraph), tenant);
  if (!isGraph && rows.length === 0) return reply({ error: 'Collection is empty', collection: input.collection }, 404);
  const base = formatRows(input.collection, rows, format);
  const content = !isGraph && input.includeGraph ? attachGraph(base, format, relationships) : base;
  const jobId = randomUUID();
  const outputDir = tenantPath(tenant, path.join(dataDir(), 'export-app', 'http'));
  const filename = `${safeName(input.collection)}-${jobId}.${extensionFor(format)}`;
  const filePath = path.join(outputDir, filename);
  await mkdir(outputDir, { recursive: true });
  await writeFile(filePath, content, 'utf8');
  const sizeBytes = new TextEncoder().encode(content).byteLength;
  const downloadUrl = `/api/v1/export/app/download/${jobId}`;

  const job: ExportJob = {
    jobId, tenantId: tenant, collection: input.collection, format: format as ExportFormat, includeGraph: Boolean(input.includeGraph), filePath, filename,
    mimeType: mimeType(format), rowCount: rows.length, relationshipCount: relationships.length, sizeBytes, createdAt: new Date().toISOString(),
  };
  appJobs.set(jobId, job);
  recordExportHistory(env.db, { id: jobId, tenantId: tenant, collection: job.collection, format: job.format, timestamp: Date.parse(job.createdAt), status: 'completed' });
  rememberExportProgress({ id: jobId, jobId, tenantId: tenant, status: 'completed', progress: 100, updatedAt: job.createdAt, downloadUrl, filename, fileSizeEstimate: sizeBytes, sizeBytes });
  return reply({ ...job, filePath: undefined, status: 'completed', progress: 100, downloadUrl });
});

export const appJobDownload = route(async ({ params, tenant }) => {
  const job = appJobs.get(params.jobId);
  if (!job || !canRead(tenant, job.tenantId)) return reply({ error: `Unknown export job: ${params.jobId}` }, 404);
  return new Response(await readFile(job.filePath), { headers: { 'Content-Type': job.mimeType, 'Content-Disposition': `attachment; filename="${job.filename}"` } });
});
