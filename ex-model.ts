// ex-model.ts: the request and job shapes of the export job routes (copy of src/routes/export/model.ts without the Elysia schemas;
// the checks that Elysia's schemas make for the routes live in ex-validate.ts).
export const EXPORT_FORMATS = ['json', 'jsonl', 'csv', 'markdown', 'v2'] as const;
export const EXPORT_SOURCES = ['vault', 'vector'] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type ExportSource = (typeof EXPORT_SOURCES)[number];
export type ExportJobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface ExportRequest { format?: ExportFormat; source?: ExportSource; collection?: string }
export interface ExportPayload { data: string; contentType: string; extension: string }

export interface ExportJobView {
  id: string;
  tenantId?: string;
  status: ExportJobStatus;
  format: ExportFormat;
  source: ExportSource;
  collection?: string;
  progress: number;
  createdAt: string;
  updatedAt: string;
  downloadUrl?: string;
  filename?: string;
  contentType?: string;
  sizeBytes?: number;
  error?: string;
}

export interface ExportHistoryJob { id: string; tenantId: string; collection: string; format: string; timestamp: number; status: string }

export function normalizeExportRequest(body: unknown): ExportRequest {
  if (!body || typeof body !== 'object') return {};
  const input = body as Record<string, unknown>;
  return {
    format: input.format as ExportFormat | undefined,
    source: input.source as ExportSource | undefined,
    collection: typeof input.collection === 'string' ? input.collection : undefined,
  };
}

export const resolveExportFormat = (format?: ExportFormat): ExportFormat => format ?? 'json';
export const resolveExportSource = (format: ExportFormat, source?: ExportSource): ExportSource => source ?? (format === 'json' ? 'vault' : 'vector');
