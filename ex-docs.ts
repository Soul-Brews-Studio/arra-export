// ex-docs.ts: the oracle_documents rows with their FTS text and concepts, as GET /api/export/documents/oracle_documents answers
// (copy of readOracleV2Documents in tools/export-app/documents.ts, which stays in core for the CLI; the tenant is passed in).
import type { Database } from 'bun:sqlite';
import { normalizeRecords, type ExportRecord } from './ex-format.ts';

type FtsRow = { content?: unknown; concepts?: unknown };

export interface OracleV2DocumentExport {
  id: string;
  source: string;
  content: string;
  concepts: string[];
  metadata: ExportRecord;
}

export function readOracleV2Documents(sqlite: Database, tenantId?: string): OracleV2DocumentExport[] {
  if (!tableExists(sqlite, 'oracle_documents')) throw new Error('oracle_documents table not found');
  const columns = tableColumns(sqlite, 'oracle_documents');
  if (!columns.includes('id')) throw new Error('oracle_documents.id column not found');

  const rows = selectDocumentRows(sqlite, columns, tenantId);
  const fts = createFtsReader(sqlite);
  return rows.map((row) => {
    const normalized = normalizeRecords([row])[0]!;
    const id = text(normalized.id);
    const source = text(normalized.source_file ?? normalized.sourceFile ?? id);
    const ftsRows = fts?.(id) ?? [];
    const content = contentFrom(ftsRows, normalized);
    const rawConcepts = normalized.concepts ?? ftsRows.find((item) => item.concepts)?.concepts;
    const concepts = parseConcepts(rawConcepts);
    return {
      id,
      source,
      content,
      concepts,
      metadata: { ...normalized, concepts },
    };
  });
}

function selectDocumentRows(sqlite: Database, columns: string[], tenantId?: string): ExportRecord[] {
  const selectList = columns.map((column) => `${quoteIdent(column)} AS ${quoteIdent(column)}`).join(', ');
  const order = columns.includes('source_file') ? 'source_file, id' : 'id';
  if (tenantId && !columns.includes('tenant_id')) return [];
  const tenantWhere = tenantId ? ` WHERE ${quoteIdent('tenant_id')} = ?` : '';
  if (tenantId) {
    return sqlite.query<ExportRecord, [string]>(
      `SELECT ${selectList} FROM ${quoteIdent('oracle_documents')}${tenantWhere} ORDER BY ${order}`,
    ).all(tenantId);
  }
  return sqlite.query<ExportRecord, []>(
    `SELECT ${selectList} FROM ${quoteIdent('oracle_documents')} ORDER BY ${order}`,
  ).all();
}

function createFtsReader(sqlite: Database): ((id: string) => FtsRow[]) | undefined {
  if (!tableExists(sqlite, 'oracle_fts')) return undefined;
  const columns = tableColumns(sqlite, 'oracle_fts');
  if (!columns.includes('id')) return undefined;
  const content = columns.includes('content') ? quoteIdent('content') : "'' AS content";
  const concepts = columns.includes('concepts') ? quoteIdent('concepts') : "'' AS concepts";
  const query = sqlite.query<FtsRow, [string]>(
    `SELECT ${content}, ${concepts} FROM ${quoteIdent('oracle_fts')} WHERE id = ?`,
  );
  return (id: string) => query.all(id);
}

function tableExists(sqlite: Database, name: string): boolean {
  const row = sqlite.query<{ name: string }, [string]>(
    "SELECT name FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')",
  ).get(name);
  return Boolean(row);
}

function tableColumns(sqlite: Database, table: string): string[] {
  return sqlite.query<{ name: string }, []>(`PRAGMA table_info(${quoteIdent(table)})`)
    .all()
    .map((row) => row.name)
    .filter(Boolean);
}

function contentFrom(ftsRows: FtsRow[], row: ExportRecord): string {
  const values = ftsRows.map((item) => text(item.content)).filter(Boolean);
  const unique = [...new Set(values)];
  return unique.length > 0 ? unique.join('\n\n---\n\n') : text(row.content ?? row.document ?? row.text);
}

function parseConcepts(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(Boolean);
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(text).filter(Boolean);
  } catch {
    // fall through to comma/space split for legacy FTS concept strings
  }
  return value.split(/[, ]+/).map((part) => part.trim()).filter(Boolean);
}

function text(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : String(value);
}

function quoteIdent(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

