// ex-history.ts: the export_jobs table (the one table this plugin owns, adopted from core by migrations/0000_adopt.sql) and the
// three history routes over it. Plain SQL on the shared handle; core uses drizzle. Copy of history-store/-list/-download/-run.ts.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { artifactPath, clean, downloadUrl, oracleV2ContentType, oracleV2Extension, oracleV2Url, rememberDone, safeName, writeOracleV2Export } from './ex-history-artifact.ts';
import { openDb } from './ex-db.ts';
import { reply } from './ex-http.ts';
import type { ExportHistoryJob } from './ex-model.ts';
import { canRead, tenantForWrite } from './ex-tenant.ts';

const COLUMNS = 'id, tenant_id AS tenantId, collection, format, timestamp, status';

export function recordExportHistory(job: { id: string; tenantId?: string | null; collection: string; format: string; timestamp: number; status: string }): void {
  openDb(true).query('INSERT INTO export_jobs (id, tenant_id, collection, format, timestamp, status) VALUES (?, ?, ?, ?, ?, ?)')
    .run(job.id, job.tenantId ?? 'default', job.collection, job.format, job.timestamp, job.status);
}

/** GET /api/export/history: the 50 newest jobs, of the request's tenant when it names one. */
export function historyList(tenant?: string): Response {
  const where = tenant ? ' WHERE tenant_id = ?' : '';
  const jobs = openDb(true).query(`SELECT ${COLUMNS} FROM export_jobs${where} ORDER BY timestamp DESC LIMIT 50`).all(...(tenant ? [tenant] : []));
  return reply({ jobs, total: jobs.length, limit: 50 });
}

/** GET /api/export/history/:jobId/download. */
export async function historyDownload(jobId: string, tenant?: string): Promise<Response> {
  const job = openDb(true).query(`SELECT ${COLUMNS} FROM export_jobs WHERE id = ?`).get(jobId) as ExportHistoryJob | null;
  if (!job || !canRead(tenant, job.tenantId)) return reply({ error: 'Export artifact not found', id: jobId }, 404);
  const filename = `${safeName(job.collection)}-${job.id}.${oracleV2Extension(job.format)}`;
  try {
    return new Response(await readFile(artifactPath(job, tenant)), {
      headers: { 'Content-Type': oracleV2ContentType(job.format), 'Content-Disposition': `attachment; filename="${filename}"` },
    });
  } catch {
    return reply({ error: 'Export artifact file not found', id: jobId }, 404);
  }
}

type RunBody = { collection: string; format: string; status?: string; oracleV2Url?: string; baseUrl?: string };

/** POST /api/export/run: record a job; with an Oracle v2 url, also write its artifact from that backend. */
export async function historyRun(body: RunBody, tenant?: string): Promise<Response> {
  const collection = clean(body.collection);
  const format = clean(body.format);
  const status = clean(body.status ?? 'completed');
  if (!collection || !format || !status) return reply({ error: 'collection, format, and status must be non-empty' }, 400);

  const baseUrl = oracleV2Url(body);
  if (baseUrl && format !== 'json' && format !== 'markdown' && format !== 'csv') {
    return reply({ error: 'Oracle v2 export supports json, markdown, or csv format only', format }, 400);
  }

  const job: ExportHistoryJob = { id: randomUUID(), tenantId: tenantForWrite(tenant), collection, format, timestamp: Date.now(), status };
  recordExportHistory(job);
  if (!baseUrl) return reply({ job }, 201);

  try {
    const artifact = await writeOracleV2Export(job, baseUrl, tenant);
    rememberDone(job, artifact);
    return reply({
      job,
      artifact: { filePath: artifact.filePath, filename: artifact.filename, contentType: oracleV2ContentType(format), documentCount: artifact.documents.length, sizeBytes: artifact.sizeBytes, downloadUrl: downloadUrl(job.id) },
      collections: artifact.collections,
    }, 201);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error), job }, 502);
  }
}
