// ex-import.ts: POST /api/export/import: restore uploaded JSON / JSONL / markdown into a vector collection (copy of
// src/routes/export/import.ts). The vector side is the vector port (ex-vector.ts). Reading the body: the route is declared `rawBody: true`
// (SDK 0.2.3), so the host hands over the exact bytes and leaves the request unread, whatever the content type (application/x-ndjson
// included); core's reader (request.text(), request.formData()) is then run on those bytes. Without bytes (a host that did not parse
// with the flag, or a direct call) it reads `request`, and when the host has used the request up, the parsed `body`.
import { documentFrom, parseRows, stringValue, type ImportFormat, type ImportPayload, type ImportRow } from './ex-import-parser.ts';
import { reply } from './ex-http.ts';
import type { VectorDocument } from './ex-types.ts';
import type { ImportStore, VectorPort } from './ex-vector.ts';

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

async function readPayload(request: Request, body: unknown, rawBody?: Uint8Array): Promise<ImportPayload> {
  const url = new URL(request.url);
  const type = request.headers.get('content-type') ?? '';
  const multipart = type.toLowerCase().includes('multipart/form-data');
  if (rawBody) {
    if (multipart) return fromForm(await new Request(request.url, { method: 'POST', headers: { 'content-type': type }, body: rawBody }).formData(), url, type);
    return { text: new TextDecoder().decode(rawBody), contentType: type, format: url.searchParams.get('format') ?? undefined, collection: url.searchParams.get('collection') ?? undefined };
  }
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

export async function importDocuments(request: Request, body: unknown, vector: VectorPort, rawBody?: Uint8Array): Promise<Response> {
  let payload: ImportPayload;
  let parsed: { rows: ImportRow[]; format: ImportFormat };
  try {
    payload = await readPayload(request, body, rawBody);
    parsed = parseRows(payload);
  } catch (error) {
    return reply({ error: 'Invalid export import payload', message: error instanceof Error ? error.message : String(error) }, 400);
  }

  let collection: string | null;
  try { collection = (payload.collection || DEFAULT_COLLECTION).trim() in await vector.models() ? (payload.collection || DEFAULT_COLLECTION).trim() : null; }
  catch (error) { return reply({ error: 'Export import failed', message: error instanceof Error ? error.message : String(error) }, 501); }
  if (!collection) return reply({ error: `Unknown vector collection: ${payload.collection ?? DEFAULT_COLLECTION}` }, 404);

  const docs = parsed.rows.map(documentFrom).filter((doc): doc is VectorDocument => Boolean(doc));
  if (docs.length === 0) return reply({ error: 'No importable documents found', parsed: parsed.rows.length, skipped: parsed.rows.length }, 400);

  try {
    await addInChunks(await vector.store(collection), docs);
    return reply({ success: true, collection, format: parsed.format, imported: docs.length, skipped: parsed.rows.length - docs.length });
  } catch (error) {
    return reply({ error: 'Export import failed', message: error instanceof Error ? error.message : String(error) }, 500);
  }
}
