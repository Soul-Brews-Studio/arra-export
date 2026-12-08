// ex-build.ts: the payload of one export job (copy of src/routes/export/build.ts + the helpers of src/cli/commands/export-legacy.ts it
// calls). Vector dumps go through the vector port; the vault side is plain SQL on oracle_documents.
import { openDb } from './ex-db.ts';
import { normalizeRecords } from './ex-format.ts';
import { resolveExportFormat, resolveExportSource, type ExportPayload, type ExportRequest } from './ex-model.ts';
import { findTable, selectRows } from './ex-tables.ts';
import { vector } from './ex-vector.ts';

const DEFAULT_COLLECTION = 'bge-m3';
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

const documents = () => selectRows(openDb(), findTable('oracle_documents')!);

export async function buildDataExportPayload(request: ExportRequest): Promise<ExportPayload> {
  const format = resolveExportFormat(request.format);
  const source = resolveExportSource(format, request.source);

  if (format === 'markdown') {
    const sections = await vector().markdownSections();
    return {
      data: `${sections}# Collection: sqlite/oracle_documents\n\n${JSON.stringify(normalizeRecords(documents()), null, 2)}\n\n`,
      contentType: 'text/markdown; charset=utf-8',
      extension: 'md',
    };
  }

  if (source === 'vault') {
    if (format !== 'json') throw new Error(`vault export does not support format: ${format}`);
    const body = { format: 'json', version: 1, exportedAt: new Date().toISOString(), tables: { oracleDocuments: documents() } };
    return { data: `${JSON.stringify(body, null, 2)}\n`, contentType: JSON_CONTENT_TYPE, extension: 'json' };
  }

  const info = vector().formatInfo(format);
  if (!info) throw new Error(`unsupported format: ${format}`);
  return { data: await vector().exportPayload(request.collection ?? DEFAULT_COLLECTION, format), contentType: info.mimeType, extension: info.extension };
}
