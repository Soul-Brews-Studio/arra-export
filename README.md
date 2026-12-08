# arra-export

Document export and import for arra: job history, the Export page's collection downloads, a batch ZIP, and restore into a vector collection. It replaces the `export` extension of core: 19 routes under `/api/export/`, with the same URLs, bodies, status codes and download headers.

## Install

```
maw plugin install Soul-Brews-Studio/arra-export
```

Update: `maw plugin update export`

No restart: the **Export** tab appears under Settings (`/export`; the page is a prebuilt bundle, `export.page.mjs`). The server side needs Bun (it reads the arra database with `bun:sqlite`) and arra with plugin-owned tables (#3132).

## Quick start

Replace `$ARRA` with where arra listens (`http://localhost:47778` by default) and add `-H "authorization: Bearer $ARRA_API_TOKEN"` when a token is set.

```
curl -s $ARRA/api/v1/export/stats
curl -s "$ARRA/api/v1/export/app?collection=oracle_documents&format=csv" -o documents.csv
curl -s -X POST $ARRA/api/v1/export/batch -H 'content-type: application/json' \
  -d '{"collections":["oracle_documents","supersede_log"],"format":"json","includeGraph":true}' -o export.zip
curl -s -X POST $ARRA/api/v1/export -H 'content-type: application/json' -d '{}'   # a job: 202, then GET /api/v1/export/<id>
```

| route | what |
|---|---|
| `POST /api/export`, `GET /api/export/:id`, `GET /api/export/:id/download` | an asynchronous job (the vault as JSON, or a vector collection in any registered format), its status, its file |
| `GET /api/export/progress`, `GET /api/export/progress/:jobId` | Server-Sent Events of a job's progress |
| `POST /api/export/run`, `GET /api/export/history`, `GET /api/export/history/:jobId/download` | job history in `export_jobs`; with `oracleV2Url` the artifact is written from a legacy Oracle v2 backend |
| `GET /api/export/oracle-v2/collections` | the collections of a legacy Oracle v2 backend |
| `GET /api/export/app`, `/app/collections`, `POST /app/run`, `GET /app/download/:jobId` | what the Export page uses: one table in json / csv / markdown / jsonl, with its graph |
| `POST /api/export/batch` | several tables as one ZIP |
| `GET /api/export/collections`, `/documents/:collection` | the tables, and one table's rows |
| `GET /api/export/stats`, `POST /api/export/test-connection` | row and size totals; open a database file read-only and count its tables |
| `POST /api/export/import` | JSON / JSONL / markdown rows into a vector collection |

## Configuration

Read at call time, the same variables core reads.

| variable | default | |
|---|---|---|
| `ORACLE_DATA_DIR` | `~/.arra-oracle-v2` | where `exports/` and `export-app/` are written (a tenant gets `tenants/<id>/` beside them) |
| `ORACLE_DB_PATH`, `DATABASE_URL` | `<data dir>/oracle.db` | the database the routes read (and `export_jobs` they write) |
| `ORACLE_COUNT_WORKER` | on | `0` counts rows on the server thread instead of the count worker (tests, tiny setups) |
| `ORACLE_HTTP_URL`, `ORACLE_PORT` | `http://localhost:47778` | where a vector job asks arra for a collection dump (`/api/vector/export`) |
| `ARRA_API_TOKEN`, `ARRA_API_KEY` | none | when set, every route answers 401 without it, as core's own routes do (`ex-guard.ts`) |
| `ORACLE_TENANT_TOKENS`, `ORACLE_TENANT_API_KEYS` | none | tenant rules, as in core; header `X-Oracle-Tenant` (or `X-Tenant-ID`, `X-Org-Id`) scopes history, documents, counts, jobs and artifacts |

The plugin owns one table, `export_jobs`, adopted from core in place by `migrations/0000_adopt.sql` (`CREATE ... IF NOT EXISTS`: a database that has the table, rows included, is not changed). Nothing is ever dropped.

## Notes

Answers match core's (`tests/parity-*.test.ts` run every route against core's own app, byte for byte for JSON, downloads and the ZIP). Where they do not, it is one of these, each pinned by a test:

- **422 detail.** A refused body or query answers 422 in core's envelope with the same `property`, `message`, `summary`, `expected` and `found`; TypeBox's long `errors` array is not reproduced. A body that is not valid JSON is the host's bare `400`.
- **Missing hook headers.** A plugin route does not run core's `onAfterHandle` hooks, so `cache-control`, `etag`, `x-api-version`, `x-frame-options` and the like are missing on the wire until the host runs the chain for plugin routes (#3152). The token check is made by the plugin itself for the same reason.
- **Vector stores.** The adapters stay in core. A vector job (`source: vector`) asks `/api/vector/export` over HTTP, so an unknown collection name fails the job ("Unknown vector collection") where core's job completed with `[]`. `POST /api/export/import`, the vector sections of a markdown job, and a format another plugin registers need the host to lend the stores (#3133): until then they answer or fail with "vector stores are not reachable from the export plugin yet".
- **Raw import bodies.** The host reads a body before the handler runs; JSON, `text/plain`, form and multipart bodies reach the import route, a raw body with another content type (`application/x-ndjson`) arrives empty. Send JSONL as `text/plain` or as a file in a multipart form.
- **Same as core, on purpose.** Batch does not scope by tenant; `test-connection` opens the file its body names (read-only, behind the token); jobs live in memory and are gone after a restart; `GET /api/export/stats` counts every table on a worker and keeps the answer 10 minutes.
- **Long jobs.** The handler answers a job with 202 at once and the export runs after the answer, so the loader's 5 s handler limit never applies to it (`tests/wire.test.ts`, with the limit cut to 400 ms).

`ex-tables.json` is arra's drizzle schema as data (table names, property keys, how each column decodes): the plugin cannot import drizzle, so it reads rows with SQL and decodes them from this list. `tests/tables.test.ts` fails when the list drifts from a checkout; `just tables` rewrites it.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-export && cd arra-export
just check        # parse every server file, plugin.json is JSON, rebuild the page bundle
just test         # bun test --isolate tests/
just tsc          # type-check (typescript and bun-types come from the arra checkout)
just build-page   # export.page.mjs from page/ (React and @arra/ui stay external); commit the result
```

The tests that compare with core need a checkout of arra with `node_modules`: `ARRA_CORE=/path/to/arra-oracle-v3 just test` (default `../arra-oracle-v3`). Without one they print `skip`; CI must check arra out at the commit under test, or those tests prove nothing. `just install` copies the plugin into `~/.arra/plugins/export`.
