// ex-handlers-jobs.ts: the five job routes (POST /api/export, GET /api/export/:id and /:id/download, GET /api/export/progress and
// /progress/:jobId). Copies of job-create / job-get / job-download / job-progress*.ts.
import { route } from './ex-handler.ts';
import { reply } from './ex-http.ts';
import { defaultExportJobManager } from './ex-jobs.ts';
import { normalizeExportRequest } from './ex-model.ts';
import { createExportProgressResponse, readRememberedExportProgress } from './ex-progress.ts';
import { SCHEMAS, validate } from './ex-validate.ts';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const jobCreate = route(({ body, request, tenant, env }) =>
  validate(SCHEMAS.jobCreate, body, request) ?? reply({ job: defaultExportJobManager().create(normalizeExportRequest(body), tenant, env) }, 202));

export const jobGet = route(({ params, tenant }) => {
  const job = defaultExportJobManager().get(params.id, tenant);
  return job ? reply({ job }) : reply({ error: 'Export job not found', id: params.id }, 404);
});

export const jobDownload = route(async ({ params, tenant }) => {
  const result = await defaultExportJobManager().download(params.id, tenant);
  return result.ok ? result.response : reply(result.body, result.status);
});

function progress(id: string, tenant?: string): Response {
  if (!id) return reply({ error: 'jobId query parameter is required' }, 400);
  const manager = defaultExportJobManager();
  const lookup = () => manager.get(id, tenant) ?? readRememberedExportProgress(id, tenant);
  if (!lookup()) return reply({ error: 'Export job not found', id }, 404);
  return createExportProgressResponse(id, lookup);
}

export const jobProgressQuery = route(({ query, tenant }) => progress(text(query.jobId) || text(query.id), tenant));
export const jobProgressGet = route(({ params, tenant }) => progress(params.jobId, tenant));
