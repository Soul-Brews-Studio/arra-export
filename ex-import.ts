// ex-import.ts: POST /api/export/import: restore uploaded JSON / JSONL / markdown into a vector collection (copy of
// src/routes/export/import.ts). The vector side is the vector port (ex-vector.ts). Reading the body: core reads `request` itself; a
// plugin route is called after the host has parsed the body (the request is then used up), so the parsed `body` is the fallback.
import { documentFrom, parseRows, stringValue, type ImportFormat, type ImportPayload, type ImportRow } from './ex-import-parser.ts';
import { reply } from './ex-http.ts';
import type { VectorDocument } from './ex-types.ts';
import { vector, type ImportStore } from './ex-vector.ts';

const DEFAULT_COLLECTION = 'bge-m3';
const CHUNK_SIZE = 500;

async function fromForm(form: { get(name: string): unknown }, url: URL, type: string): Promise<ImportPayload> {
  const file = form.get('file');
  const textField = form.get('data');
  return {
    text: file instanceof File ? await file.text() : typeof textField === 'string' ? textField : '',
    filename: file instanceof File ? file.name : undefined,
    contentType: file instanceof File ? file.type : type,
    format: stringValue(form.get('format')),
    collection: stringValue(form.get('collection')) ?? url.searchParams.get('collection') ?? undefined,
  };
}

async function readPayload(request: Request, body: unknown): Promise<ImportPayload> {
  const url = new URL(request.url);
  const type = request.headers.get('content-type') ?? '';
  const multipart = type.toLowerCase().includes('multipart/form-data');
  if (!request.bodyUsed) {
    if (multipart) return fromForm(await request.formData(), url, type);
    return { text: await request.text(), contentType: type, format: url.searchParams.get('format') ?? undefined, collection: url.searchParams.get('collection') ?? undefined };
  }
  // The host has read the body already: rebuild what core's reader would have had.
  if (multipart && body && typeof body === 'object') {
    const form = new FormData();
    for (const [key, value] of Object.entries(body as Record<string, unknown>)) if (typeof value === 'string' || value instanceof Blob) form.set(key, value);
    return fromForm(form, url, type);
  }
  const text = typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body);
  return { text, contentType: type, format: url.searchParams.get('format') ?? undefined, collection: url.searchParams.get('collection') ?? undefined };
}

async function addInChunks(store: ImportStore, docs: VectorDocument[]): Promise<void> {
  for (let index = 0; index < docs.length; index += CHUNK_SIZE) await store.addDocuments(docs.slice(index, index + CHUNK_SIZE));
}

export async function importDocuments(request: Request, body: unknown): Promise<Response> {
  let payload: ImportPayload;
  let parsed: { rows: ImportRow[]; format: ImportFormat };
  try {
    payload = await readPayload(request, body);
    parsed = parseRows(payload);
  } catch (error) {
    return reply({ error: 'Invalid export import payload', message: error instanceof Error ? error.message : String(error) }, 400);
  }

  let collection: string | null;
  try { collection = (payload.collection || DEFAULT_COLLECTION).trim() in vector().models() ? (payload.collection || DEFAULT_COLLECTION).trim() : null; }
  catch (error) { return reply({ error: 'Export import failed', message: error instanceof Error ? error.message : String(error) }, 501); }
  if (!collection) return reply({ error: `Unknown vector collection: ${payload.collection ?? DEFAULT_COLLECTION}` }, 404);

  const docs = parsed.rows.map(documentFrom).filter((doc): doc is VectorDocument => Boolean(doc));
  if (docs.length === 0) return reply({ error: 'No importable documents found', parsed: parsed.rows.length, skipped: parsed.rows.length }, 400);

  try {
    const store = vector().store(collection);
    await store.connect();
    await store.ensureCollection();
    await addInChunks(store, docs);
    return reply({ success: true, collection, format: parsed.format, imported: docs.length, skipped: parsed.rows.length - docs.length });
  } catch (error) {
    return reply({ error: 'Export import failed', message: error instanceof Error ? error.message : String(error) }, 500);
  }
}
