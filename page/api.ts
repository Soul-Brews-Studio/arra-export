// Export API for the page: list exportable collections and run an export, either from this oracle's own database or,
// through this server's proxy, from an old Oracle v2. Port of arra's api/export.ts: every request goes through the
// Studio's `host` (fetchJson / api) instead of arra's API_BASE, so it follows the ?host= the Studio is connected to.
import {
  localRunPayload, normalizeExportCollections, normalizeExportFormats, ORACLE_V2_FORMATS, oracleV2CollectionsPath,
  oracleV2RunPayload, type ExportCollection, type ExportFormat, type ExportSource,
} from './exportModel';
import { apiPathUrl, progressPatch, resolveDownloadLink, type ExportDownloadLink, type ExportProgressState } from './exportJob';

/** The part of the Studio's PluginHost (frontend/src/plugins/host.ts) this page needs. */
export interface ExportHost {
  api(path: string): string;
  fetchJson<T = unknown>(path: string, init?: RequestInit): Promise<T>;
}

export interface ExportCatalog { collections: ExportCollection[]; formats: ExportFormat[] }

export async function listExportCollections(host: ExportHost, source: ExportSource, oracleV2Url: string): Promise<ExportCatalog> {
  if (source === 'oracle-v2') {
    const body = await host.fetchJson(oracleV2CollectionsPath(oracleV2Url));
    return { collections: normalizeExportCollections(body), formats: ORACLE_V2_FORMATS };
  }
  const body = await host.fetchJson('/api/v1/export/app/collections');
  return { collections: normalizeExportCollections(body), formats: normalizeExportFormats(body) };
}

export interface ExportRunOptions {
  source: ExportSource;
  collection: string;
  format: ExportFormat;
  includeGraph: boolean;
  oracleV2Url: string;
}

export interface ExportRunResult { link: ExportDownloadLink; patch: Partial<ExportProgressState> }

export async function runExport(host: ExportHost, opts: ExportRunOptions): Promise<ExportRunResult> {
  const v2 = opts.source === 'oracle-v2';
  if (v2 && !ORACLE_V2_FORMATS.includes(opts.format)) {
    throw new Error('Oracle v2 export supports JSON, CSV and Markdown only.');
  }
  const path = v2 ? '/api/v1/export/run' : '/api/v1/export/app/run';
  const payload = v2
    ? oracleV2RunPayload(opts.collection, opts.format, opts.oracleV2Url)
    : localRunPayload(opts.collection, opts.format, opts.includeGraph);
  const body = await host.fetchJson(path, { method: 'POST', body: JSON.stringify(payload) });
  const link = resolveDownloadLink(host.api('/api'), body, opts.collection, opts.format);
  if (!link) throw new Error('Export response did not include a download URL or job id.');
  return { link, patch: progressPatch(body) };
}

/** SSE stream of progress events for a job still running (an EventSource cannot send headers, so it takes a plain URL). */
export function exportProgressUrl(host: ExportHost, jobId: string): string {
  return apiPathUrl(host.api('/api'), `/api/v1/export/progress?jobId=${encodeURIComponent(jobId)}`);
}
