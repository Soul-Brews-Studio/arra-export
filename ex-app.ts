// ex-app.ts: the Export page's formats, table reads and graph, shared by the app routes (copy of src/routes/export/app.ts, which loads
// tools/export-app/formats.ts and graph.ts at call time; those are ex-format.ts and ex-app-graph.ts here).
import type { Database } from 'bun:sqlite';
import { graphRelationships } from './ex-app-graph.ts';
import { extensionFor as baseExtension, formatCollection, normalizeRecords, type ExportRecord } from './ex-format.ts';
import { findTable, selectRows, TABLES, type TableMeta } from './ex-tables.ts';

export type { ExportRecord };
type BaseExportFormat = 'json' | 'csv' | 'markdown';
export type ExportFormat = BaseExportFormat | 'jsonl';
export interface ExportJob {
  jobId: string;
  tenantId?: string;
  collection: string;
  format: ExportFormat;
  includeGraph: boolean;
  filePath: string;
  filename: string;
  mimeType: string;
  rowCount: number;
  relationshipCount: number;
  sizeBytes: number;
  createdAt: string;
}

export const APP_EXPORT_FORMATS = ['json', 'csv', 'markdown', 'jsonl'] as const;
export const GRAPH_COLLECTION = 'relationships';

export const safeName = (value: string): string => value.replace(/[^a-zA-Z0-9._-]/g, '_');
export const isExportFormat = (value: unknown): value is ExportFormat => typeof value === 'string' && APP_EXPORT_FORMATS.includes(value as ExportFormat);
export const truthy = (value: unknown): boolean => value === true || value === 'true' || value === '1';
export const extensionFor = (format: ExportFormat): string => (format === 'jsonl' ? 'jsonl' : baseExtension(format));
export { graphRelationships, normalizeRecords, findTable, selectRows, TABLES };

export function mimeType(format: ExportFormat): string {
  if (format === 'csv') return 'text/csv; charset=utf-8';
  if (format === 'markdown') return 'text/markdown; charset=utf-8';
  if (format === 'jsonl') return 'application/x-ndjson; charset=utf-8';
  return 'application/json; charset=utf-8';
}

export function formatRows(name: string, rows: ExportRecord[], format: ExportFormat): string {
  return format === 'jsonl' ? rows.map((row) => JSON.stringify(row)).join('\n') + '\n' : formatCollection(name, rows, format);
}

function csvCell(value: unknown): string {
  const text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

export async function allCollections(sqlite: Database, tenant?: string): Promise<Record<string, ExportRecord[]>> {
  return Object.fromEntries(TABLES.map((table) => [table.name, normalizeRecords(selectRows(sqlite, table, tenant))]));
}

export function attachGraph(content: string, format: ExportFormat, relationships: ExportRecord[]): string {
  if (relationships.length === 0) return content;
  if (format === 'json') {
    const payload = JSON.parse(content);
    payload.graph = { relationshipCount: relationships.length, relationships };
    return `${JSON.stringify(payload, null, 2)}\n`;
  }
  if (format === 'jsonl') {
    const graphRows = relationships.map((row) => JSON.stringify({ collection: 'relationships', ...row }));
    return `${content}${graphRows.join('\n')}\n`;
  }
  if (format === 'markdown') {
    const lines = ['# graph_relationships', '', `Rows: ${relationships.length}`, ''];
    relationships.forEach((row, index) => lines.push(`## relationship-${index + 1}`, '', `- **type**: ${row.type}`, `- **from**: ${row.from}`, `- **to**: ${row.to}`, `- **metadata**: \`${JSON.stringify(row.metadata ?? {})}\``, ''));
    return `${content}\n\n${lines.join('\n')}`;
  }
  const header = 'relationship_type,from,to,metadata';
  const rows = relationships.map((row) => [row.type, row.from, row.to, row.metadata].map(csvCell).join(','));
  return `${content}\n${header}\n${rows.join('\n')}\n`;
}

/** Jobs written by POST /api/export/app/run, read by GET /api/export/app/download/:jobId. */
export const appJobs = new Map<string, ExportJob>();

/** What GET /api/export/app and POST /api/export/app/run both do before they answer: the rows of one collection (or the graph). */
export async function collectRows(sqlite: Database, collection: string, includeGraph: boolean, tenant?: string):
  Promise<{ rows: ExportRecord[]; relationships: ExportRecord[]; isGraph: boolean; table?: TableMeta }> {
  const isGraph = collection === GRAPH_COLLECTION;
  const table = findTable(collection);
  if (!isGraph && !table) return { rows: [], relationships: [], isGraph, table };
  const all = includeGraph || isGraph ? await allCollections(sqlite, tenant) : {};
  const relationships = includeGraph || isGraph ? graphRelationships(all) as ExportRecord[] : [];
  const rows = isGraph ? relationships : normalizeRecords(selectRows(sqlite, table!, tenant));
  return { rows, relationships, isGraph, table };
}
