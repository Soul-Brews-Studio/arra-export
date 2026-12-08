// ex-handlers-core.ts: POST /api/export/batch, GET /api/export/collections, GET /api/export/documents/:collection, GET /api/export/stats,
// POST /api/export/test-connection, POST /api/export/import. Copies of batch / collections-list / documents-get / stats /
// test-connection / import.ts.
import { readOracleV2Documents } from './ex-docs.ts';
import { EXPORT_FORMATS, extensionFor, formatCollection, graphRelationships, normalizeRecords, type ExportFormat, type ExportRecord } from './ex-format.ts';
import { route } from './ex-handler.ts';
import { reply } from './ex-http.ts';
import { importDocuments } from './ex-import.ts';
import { buildExportStats } from './ex-stats.ts';
import { findTable, selectRows, TABLES } from './ex-tables.ts';
import { testConnection } from './ex-conn.ts';
import { SCHEMAS, validate } from './ex-validate.ts';
import { zip, type ZipFile } from './ex-zip.ts';

const encoder = new TextEncoder();
const safeFileName = (collection: string): string => collection.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'collection';

function uniqueNames(input: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of input) {
    const trimmed = name.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function makeFiles(collections: Record<string, ExportRecord[]>, names: string[], format: ExportFormat, includeGraph: boolean): ZipFile[] {
  const extension = extensionFor(format);
  const files = names.map((name) => ({ name: `${safeFileName(name)}.${extension}`, data: encoder.encode(formatCollection(name, collections[name] ?? [], format)) }));
  if (includeGraph) files.push({ name: `relationships.${extension}`, data: encoder.encode(formatCollection('relationships', graphRelationships(collections), format)) });
  return files;
}

/** The tables batch lists: every drizzle schema table except audit_log (ex-tables.json marks it `batch: false`). */
const batchCollections = (): string[] => TABLES.filter((table) => table.batch !== false).map((table) => table.name);

export const batch = route(({ body, request, env }) => {
  const invalid = validate(SCHEMAS.batch, body, request);
  if (invalid) return invalid;
  const input = body as { collections: string[]; format: ExportFormat; includeGraph?: boolean };
  const names = uniqueNames(input.collections);
  if (names.length === 0) return reply({ error: 'At least one collection is required' }, 400);
  const available = new Set(batchCollections());
  const missing = names.find((name) => !available.has(name));
  if (missing) return reply({ error: `Unknown export collection: ${missing}`, collections: [...available].sort() }, 404);

  const sqlite = env.sql;
  const collections: Record<string, ExportRecord[]> = {};
  for (const name of names) collections[name] = normalizeRecords(selectRows(sqlite, findTable(name)!));   // core's batch does not scope by tenant
  return new Response(zip(makeFiles(collections, names, input.format, Boolean(input.includeGraph))), {
    headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="arra-export-batch.zip"', 'X-Export-Collections': names.join(',') },
  });
});

export const collectionsList = route(({ tenant, env }) => {
  const sqlite = env.sql;
  return reply({
    collections: TABLES.map((table) => ({ name: table.name, rowCount: selectRows(sqlite, table, tenant).length, documentsUrl: `/api/v1/export/documents/${encodeURIComponent(table.name)}` })),
    formats: EXPORT_FORMATS,
    documents: { collection: 'oracle_documents', url: '/api/v1/export/documents/oracle_documents' },
  });
});

export const documentsGet = route(({ params, tenant, env }) => {
  const sqlite = env.sql;
  if (params.collection === 'oracle_documents') {
    const documents = readOracleV2Documents(sqlite, tenant);
    return reply({ collection: params.collection, count: documents.length, documents });
  }
  const table = findTable(params.collection);
  if (!table) return reply({ error: `Unknown export collection: ${params.collection}` }, 404);
  const rows = normalizeRecords(selectRows(sqlite, table, tenant));
  return reply({ collection: params.collection, count: rows.length, documents: rows });
});

export const stats = route(async ({ env }) => reply(await buildExportStats(env.sql)));

export const testConnectionHandler = route(({ body, request, env }) => validate(SCHEMAS.testConnection, body, request) ?? reply(testConnection(body, env.sql)));

export const importHandler = route(({ request, body, rawBody, env }) => importDocuments(request, body, env.vector, rawBody));

