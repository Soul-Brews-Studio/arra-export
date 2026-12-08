// ex-vector.ts: the one door to vector stores and the export format registry, which stay in core (src/vector/*; /api/vector/export is
// core's and stays). What `ctx.host.vector` (SDK 0.2.2) serves is used: the configured collections (`models()`) and, for an import,
// the connected store (`connect(model).addDocuments`, which needs host.write ["vector"]). What it does not serve is a whole collection
// as a dump (its store has query / addDocuments / deleteDocuments, no listing), so a dump is asked of core's own
// `GET /api/vector/export`, with the caller's own credentials, and a format another plugin registered is looked up on
// `GET /api/vector/export/formats`. A host that lends a dump (`host.vector.export`) replaces `fetchDump` and `fetchFormats`.
import type { PluginHost } from './plugin-sdk.d.ts';
import type { VectorDocument } from './ex-types.ts';

export interface FormatInfo { format: string; mimeType: string; extension: string }
export interface ImportStore { addDocuments(docs: VectorDocument[]): Promise<void> }
export interface VectorPort {
  /** Embedding collections an import may target (`name in await models()`). */
  models(): Promise<Record<string, { collection: string; model?: string; adapter?: string }>>;
  /** The connected store of one collection (core connects it and makes sure the collection is there). */
  store(model: string): Promise<ImportStore>;
  /** A collection's dump as text in a registered format. */
  exportPayload(collection: string, format: string): Promise<string>;
  /** Every collection as markdown sections, as core's buildAllVectorMarkdownPayload writes them. */
  markdownSections(): Promise<string>;
  formatInfo(format: string): Promise<FormatInfo | undefined>;
}

/** The five formats core registers itself (src/vector/export-formats.ts). */
const BUILTIN: Record<string, FormatInfo> = {
  json: { format: 'json', mimeType: 'application/json; charset=utf-8', extension: 'json' },
  jsonl: { format: 'jsonl', mimeType: 'application/x-ndjson; charset=utf-8', extension: 'jsonl' },
  csv: { format: 'csv', mimeType: 'text/csv; charset=utf-8', extension: 'csv' },
  markdown: { format: 'markdown', mimeType: 'text/markdown; charset=utf-8', extension: 'md' },
  v2: { format: 'v2', mimeType: 'application/json; charset=utf-8', extension: 'v2.json' },
};

const FORWARD = ['authorization', 'x-api-key', 'cookie'];

/** Where core listens: ORACLE_HTTP_URL when set, else the address this request came in on, else the default port. */
export function coreBase(request?: Request, env: Record<string, string | undefined> = process.env): string {
  const explicit = env.ORACLE_HTTP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  if (request) { try { return new URL(request.url).origin; } catch { /* fall through */ } }
  return `http://localhost:${env.ORACLE_PORT?.trim() || env.PORT?.trim() || '47778'}`;
}

/** The caller's own credentials: a job asks core for its dump as the person who asked for the job. */
function credentials(request?: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of FORWARD) { const value = request?.headers.get(name); if (value) out[name] = value; }
  return out;
}

async function refusal(response: Response, what: string): Promise<Error> {
  const body = await response.json().catch(() => ({})) as { error?: string; message?: string };
  return new Error(body.message ?? body.error ?? `${what} answered ${response.status}`);
}

async function fetchDump(request: Request | undefined, collection: string, format: string): Promise<string> {
  const url = `${coreBase(request)}/api/vector/export?${new URLSearchParams({ collection, format })}`;
  const response = await fetch(url, { headers: credentials(request) });
  if (response.ok) return response.text();
  throw await refusal(response, 'vector export');
}

async function fetchFormats(request: Request | undefined): Promise<FormatInfo[]> {
  const response = await fetch(`${coreBase(request)}/api/vector/export/formats`, { headers: credentials(request) });
  if (!response.ok) throw await refusal(response, 'vector export formats');
  const body = await response.json() as { formats?: FormatInfo[] };
  return body.formats ?? [];
}

/** The vector port of one call: `host.vector` for the stores, core's HTTP API for dumps. `request` carries the credentials. */
export function vectorOf(host: PluginHost, request?: Request): VectorPort {
  const need = () => { if (!host.vector) throw new Error('export needs host.vector: plugin.json host.needs'); return host.vector; };
  return {
    models: async () => need().models(),
    store: async (model) => need().connect(model),
    exportPayload: (collection, format) => fetchDump(request, collection, format),
    async markdownSections() {
      const sections: string[] = [];
      const seen = new Set<string>();
      for (const [key, preset] of Object.entries(await need().models())) {
        if (preset.adapter && preset.adapter !== 'lancedb') continue;
        if (seen.has(preset.collection)) continue;
        seen.add(preset.collection);
        sections.push(`# Collection: vector/${preset.collection}\n\n`);
        try { sections.push(await fetchDump(request, key, 'markdown'), '\n\n'); }
        catch (error) { sections.push(`Error: ${error instanceof Error ? error.message : String(error)}\n\n`); }
      }
      return sections.join('');
    },
    async formatInfo(format) {
      const name = format.trim().toLowerCase();
      if (BUILTIN[name]) return BUILTIN[name];
      try { return (await fetchFormats(request)).find((item) => item.format === name); } catch { return undefined; }
    },
  };
}
