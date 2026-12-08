// ex-history-artifact.ts: legacy Oracle v2 export artifacts: names, paths, content types and the writer (copy of
// src/routes/export/history-artifact.ts; the tenant is passed in).
// Legacy Oracle v2 export artifacts: names, paths, content types and the writer, shared by the history routes.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataDir } from './ex-db.ts';
import type { ExportHistoryJob } from './ex-model.ts';
import { rememberExportProgress } from './ex-progress.ts';
import { tenantPath } from './ex-tenant.ts';
import { formatOracleV2DocumentsCsv } from './ex-v2-csv.ts';
import { createOracleV2Client, type OracleV2Document } from './ex-v2-client.ts';
import { formatOracleV2DocumentsMarkdown } from './ex-v2-md.ts';

export function clean(value: string): string {
  return value.trim();
}

export function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'export';
}

export function oracleV2Url(body: { oracleV2Url?: string; baseUrl?: string }): string | undefined {
  return (body.oracleV2Url ?? body.baseUrl)?.trim() || undefined;
}

export function oracleV2Extension(format: string): string {
  if (format === 'markdown') return 'md';
  if (format === 'csv') return 'csv';
  return 'json';
}

export function oracleV2ContentType(format: string): string {
  if (format === 'markdown') return 'text/markdown; charset=utf-8';
  if (format === 'csv') return 'text/csv; charset=utf-8';
  return 'application/json; charset=utf-8';
}

export function downloadUrl(jobId: string): string {
  return `/api/v1/export/history/${encodeURIComponent(jobId)}/download`;
}

/** Where a job's artifact lives: under the REQUEST's tenant folder, as core's tenantDataPath does. */
export function artifactPath(job: ExportHistoryJob, tenant?: string): string {
  const filename = `${safeName(job.collection)}-${job.id}.${oracleV2Extension(job.format)}`;
  return path.join(tenantPath(tenant, path.join(dataDir(), 'exports', 'oracle-v2')), filename);
}

export function rememberDone(job: ExportHistoryJob, artifact: { filename: string; sizeBytes: number }): void {
  rememberExportProgress({
    id: job.id,
    jobId: job.id,
    tenantId: job.tenantId,
    status: 'completed',
    progress: 100,
    updatedAt: new Date(job.timestamp).toISOString(),
    downloadUrl: downloadUrl(job.id),
    filename: artifact.filename,
    sizeBytes: artifact.sizeBytes,
    fileSizeEstimate: artifact.sizeBytes,
  });
}

export async function writeOracleV2Export(
  job: ExportHistoryJob,
  baseUrl: string,
  tenant?: string,
): Promise<{ filePath: string; filename: string; sizeBytes: number; documents: OracleV2Document[]; collections: string[] }> {
  const client = createOracleV2Client({ baseUrl });
  const collections = await client.listCollections();
  const names = collections.map((item) => item.name);
  if (!names.includes(job.collection)) throw new Error(`Oracle v2 collection not found: ${job.collection}`);

  const documents = await client.listDocuments(job.collection);
  const exportedAt = new Date(job.timestamp).toISOString();
  const filename = `${safeName(job.collection)}-${job.id}.${oracleV2Extension(job.format)}`;
  const outputDir = tenantPath(tenant, path.join(dataDir(), 'exports', 'oracle-v2'));
  const filePath = path.join(outputDir, filename);
  const input = { baseUrl, collection: job.collection, exportedAt, documents, collections };
  const payload = job.format === 'markdown'
    ? formatOracleV2DocumentsMarkdown(input)
    : job.format === 'csv'
      ? formatOracleV2DocumentsCsv(input)
      : `${JSON.stringify({
      version: 1,
      source: 'oracle-v2',
      baseUrl,
      exportedAt,
      collection: job.collection,
      documentCount: documents.length,
      collections,
      documents,
    }, null, 2)}\n`;

  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, payload, 'utf8');
  return { filePath, filename, sizeBytes: new TextEncoder().encode(payload).byteLength, documents, collections: names };
}
