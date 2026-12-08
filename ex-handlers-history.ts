// ex-handlers-history.ts: POST /api/export/run, GET /api/export/history, GET /api/export/history/:jobId/download and
// GET /api/export/oracle-v2/collections. Copies of history-*.ts and oracle-v2-collections.ts.
import { route } from './ex-handler.ts';
import { oracleV2Url } from './ex-history-artifact.ts';
import { historyDownload, historyList, historyRun } from './ex-history.ts';
import { reply } from './ex-http.ts';
import { createOracleV2Client } from './ex-v2-client.ts';
import { SCHEMAS, validate } from './ex-validate.ts';

export const runHandler = route(({ body, request, tenant }) =>
  validate(SCHEMAS.historyRun, body, request) ?? historyRun(body as Parameters<typeof historyRun>[0], tenant));

export const historyListHandler = route(({ tenant }) => historyList(tenant));
export const historyDownloadHandler = route(({ params, tenant }) => historyDownload(params.jobId, tenant));

export const oracleV2Collections = route(async ({ query, request }) => {
  const invalid = validate(SCHEMAS.v2Collections, query, request);
  if (invalid) return invalid;
  const baseUrl = oracleV2Url(query);
  if (!baseUrl) return reply({ error: 'baseUrl query parameter is required' }, 400);
  try {
    const collections = await createOracleV2Client({ baseUrl }).listCollections();
    return reply({ baseUrl, collections, total: collections.length });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, 502);
  }
});
