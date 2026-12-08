// ex-jobs.ts: the asynchronous export jobs behind POST /api/export, GET /api/export/:id and its download (copy of
// src/routes/export/jobs.ts). Jobs live in memory; a job runs after the request has been answered (queueMicrotask), so the
// handler's 5 s limit covers only the answer, never the export. The tenant is passed in; core reads it from an AsyncLocalStorage.
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildDataExportPayload } from './ex-build.ts';
import { dataDir } from './ex-db.ts';
import { resolveExportFormat, resolveExportSource, type ExportJobStatus, type ExportJobView, type ExportPayload, type ExportRequest } from './ex-model.ts';
import { canRead, tenantPath } from './ex-scope.ts';
import type { Env } from './ex-host.ts';

export type ExportBuilder = (request: ExportRequest, progress: (value: number) => void, env: Env) => Promise<ExportPayload>;
type StoredExportJob = ExportJobView & { filePath?: string };

export interface ExportJobManagerOptions {
  build?: ExportBuilder;
  outputDir?: string;
  id?: () => string;
  now?: () => Date;
}

export type ExportDownload = { ok: true; response: Response } | { ok: false; status: 404 | 409; body: Record<string, unknown> };

const clampProgress = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));
const safeExtension = (extension: string): string => extension.replace(/[^a-z0-9.-]/gi, '') || 'txt';

function jobView(job: StoredExportJob): ExportJobView {
  const { filePath: _filePath, ...view } = job;
  return view;
}

function setJobStatus(job: StoredExportJob, status: ExportJobStatus, now: () => Date): void {
  job.status = status;
  job.updatedAt = now().toISOString();
}

export function createExportJobManager(options: ExportJobManagerOptions = {}) {
  const jobs = new Map<string, StoredExportJob>();
  const build = options.build ?? buildDataExportPayload;
  const newId = options.id ?? randomUUID;
  const now = options.now ?? (() => new Date());

  async function run(job: StoredExportJob, request: ExportRequest, env: Env): Promise<void> {
    try {
      setJobStatus(job, 'running', now);
      job.progress = 5;
      const payload = await build(request, (value) => {
        job.progress = clampProgress(value);
        job.updatedAt = now().toISOString();
      }, env);
      const outputDir = options.outputDir ?? path.join(dataDir(), 'exports');
      const jobOutputDir = job.tenantId ? tenantPath(job.tenantId, outputDir) : outputDir;
      await mkdir(jobOutputDir, { recursive: true });
      const filename = `oracle-export-${job.id}.${safeExtension(payload.extension)}`;
      const filePath = path.join(jobOutputDir, filename);
      await writeFile(filePath, payload.data, 'utf8');
      job.filePath = filePath;
      job.filename = filename;
      job.contentType = payload.contentType;
      job.sizeBytes = new TextEncoder().encode(payload.data).byteLength;
      job.downloadUrl = `/api/v1/export/${job.id}/download`;
      job.progress = 100;
      setJobStatus(job, 'completed', now);
    } catch (error) {
      job.error = error instanceof Error ? error.message : String(error);
      job.progress = 100;
      setJobStatus(job, 'failed', now);
    }
  }

  return {
    create(request: ExportRequest = {}, tenant: string | undefined, env: Env): ExportJobView {
      const id = newId();
      const format = resolveExportFormat(request.format);
      const source = resolveExportSource(format, request.source);
      const timestamp = now().toISOString();
      const job: StoredExportJob = { id, tenantId: tenant, status: 'queued', format, source, collection: request.collection, progress: 0, createdAt: timestamp, updatedAt: timestamp };
      jobs.set(id, job);
      queueMicrotask(() => void run(job, { ...request, format, source }, env));
      return jobView(job);
    },

    get(id: string, tenant?: string): ExportJobView | null {
      const job = jobs.get(id);
      if (job && !canRead(tenant, job.tenantId)) return null;
      return job ? jobView(job) : null;
    },

    async download(id: string, tenant?: string): Promise<ExportDownload> {
      const job = jobs.get(id);
      if (!job || !canRead(tenant, job.tenantId)) return { ok: false, status: 404, body: { error: 'Export job not found', id } };
      if (job.status !== 'completed' || !job.filePath) return { ok: false, status: 409, body: { error: 'Export job is not ready', job: jobView(job) } };
      return {
        ok: true,
        response: new Response(Bun.file(job.filePath), {
          headers: { 'Content-Type': job.contentType ?? 'application/octet-stream', 'Content-Disposition': `attachment; filename="${job.filename}"`, 'X-Export-Job-Id': job.id },
        }),
      };
    },
  };
}

export type ExportJobManager = ReturnType<typeof createExportJobManager>;
let shared: ExportJobManager | null = null;
/** The server-wide manager (made on first use, so ORACLE_DATA_DIR is read after the env is set). */
export const defaultExportJobManager = (): ExportJobManager => (shared ??= createExportJobManager());
/** Tests: put a manager in place (one with a slow builder, say), or null to drop the shared one and its jobs. */
export const useExportJobManager = (manager: ExportJobManager | null): void => { shared = manager; };
