// ex-vector.ts: the one door to vector stores and the export format registry, which stay in core (src/vector/*; /api/vector/export
// is core's and stays). Core's vector adapters (LanceDB and the rest) cannot be imported by a plugin, so the default port asks core's
// own HTTP API for what that API serves (a collection dump in a format) and says "unavailable" for what it does not (adding
// documents to a store, listing the stores). Tests and the host (#3133 `host.vector`, when it exists) hand a full port to setVectorPort.
export interface ImportStore {
  connect(): Promise<void>;
  ensureCollection(): Promise<void>;
  addDocuments(docs: unknown[]): Promise<void>;
}
export interface FormatInfo { format: string; mimeType: string; extension: string }
export interface VectorPort {
  /** Embedding collections an import may target (`name in models()`); throws when the port cannot list them. */
  models(): Record<string, unknown>;
  store(collection: string): ImportStore;
  /** A collection's dump as text in a registered format (core's buildVectorExportPayload). */
  exportPayload(collection: string, format: string): Promise<string>;
  /** Every collection as markdown sections (core's buildAllVectorMarkdownPayload). */
  markdownSections(): Promise<string>;
  formatInfo(format: string): FormatInfo | undefined;
}

export const UNAVAILABLE = 'vector stores are not reachable from the export plugin yet (they need the host API, #3133)';

/** The five formats core registers itself (src/vector/export-formats.ts). A format another plugin adds is not known here. */
const BUILTIN: Record<string, FormatInfo> = {
  json: { format: 'json', mimeType: 'application/json; charset=utf-8', extension: 'json' },
  jsonl: { format: 'jsonl', mimeType: 'application/x-ndjson; charset=utf-8', extension: 'jsonl' },
  csv: { format: 'csv', mimeType: 'text/csv; charset=utf-8', extension: 'csv' },
  markdown: { format: 'markdown', mimeType: 'text/markdown; charset=utf-8', extension: 'md' },
  v2: { format: 'v2', mimeType: 'application/json; charset=utf-8', extension: 'v2.json' },
};

function coreBase(env: Record<string, string | undefined> = process.env): string {
  const port = env.ORACLE_PORT?.trim() || env.PORT?.trim() || '47778';
  return (env.ORACLE_HTTP_URL?.trim() || `http://localhost:${port}`).replace(/\/+$/, '');
}

async function viaCore(collection: string, format: string): Promise<string> {
  const headers: Record<string, string> = {};
  const token = process.env.ARRA_API_KEY?.trim() || process.env.ARRA_API_TOKEN?.trim();
  if (token) headers.authorization = `Bearer ${token}`;
  const url = `${coreBase()}/api/vector/export?${new URLSearchParams({ collection, format })}`;
  const response = await fetch(url, { headers });
  if (response.ok) return response.text();
  const body = await response.json().catch(() => ({})) as { error?: string; message?: string };
  throw new Error(body.message ?? body.error ?? `vector export answered ${response.status}`);
}

export const defaultPort: VectorPort = {
  models() { throw new Error(UNAVAILABLE); },
  store() { throw new Error(UNAVAILABLE); },
  exportPayload: viaCore,
  markdownSections() { return Promise.reject(new Error(UNAVAILABLE)); },
  formatInfo: (format) => BUILTIN[format.trim().toLowerCase()],
};

let port: VectorPort = defaultPort;
export const vector = (): VectorPort => port;
/** Tests / host: put a port in place, or null for the default. */
export function setVectorPort(next: VectorPort | null): void { port = next ?? defaultPort; }
