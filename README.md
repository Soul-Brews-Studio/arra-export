# arra-export

Document export and import for arra: job history, the Export page's collection downloads, a batch ZIP, and restore into a vector collection. It replaces the `export` extension of core: 19 routes under `/api/export/`, with the same URLs, bodies, status codes and download headers. Without it an arra answers `404 { error: "moved to plugin", ... }` on those URLs, and `maw arra export` says how to install it.

## Install

```
maw plugin install Soul-Brews-Studio/arra-export
```

Update: `maw plugin update export`

No restart: the **Export** tab appears under Settings (`/export`; the page is a prebuilt bundle, `export.page.mjs`). It needs an arra with plugin SDK 0.2.3 (`plugin.json` says `sdk: ^0.2.3`, `host.needs: [db, tenant, vector]`, `host.write: [db, vector]`, and `rawBody: true` on the import route): the database is `ctx.host.db` (it writes only `export_jobs`, which the plugin owns), the tenant is `ctx.host.tenant`, the stores are `ctx.host.vector`, and arra's own token check guards every route.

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

Read at call time. The token, the tenant rules (`ORACLE_TENANT_TOKENS`, `ORACLE_TENANT_API_KEYS`, the `X-Oracle-Tenant`, `X-Tenant-ID` and `X-Org-Id` headers) and the 401 answers are arra's own: the plugin has no guard and no header rules of its own, and a request that names a bad tenant never reaches it.

| variable | default | |
|---|---|---|
| `ORACLE_DATA_DIR` | `~/.arra-oracle-v2` | where `exports/` and `export-app/` are written (a tenant gets `tenants/<id>/` beside them), as the extension did |
| `ORACLE_DB_PATH`, `DATABASE_URL` | `<data dir>/oracle.db` | only for the count worker, which opens its own read-only connection on its own thread |
| `ORACLE_COUNT_WORKER` | on | `0` counts rows on the server thread instead of the count worker (tests, tiny setups) |
| `ORACLE_HTTP_URL` | the address the request came in on | where a vector job asks arra for a collection dump (`/api/vector/export`), with the caller's own `authorization`, `x-api-key` and `cookie` |

The plugin owns one table, `export_jobs`, adopted from core in place by `migrations/0000_adopt.sql` (`CREATE ... IF NOT EXISTS`: a database that has the table, rows included, is not changed). Nothing is ever dropped. Core keeps the drizzle schema of the table (its backup lists every drizzle table).

Handler limits: `stats`, `app`, `app/run`, `batch` and `documents/:collection` build their answer in memory and have `timeoutMs: 25000` (the default is 5 s; arra's HTTP layer cuts at 30 s, `ARRA_REQUEST_TIMEOUT_MS`). Measured read-only on a 524,191-document index (5.5 GB): `app/run` of `oracle_documents` 2.2 to 3.0 s and up to 4.6 GB of memory for the four formats; a cold `stats` 5.7 s; `documents/oracle_documents` 3.4 s of work plus 3.7 s of JSON and a 0.9 GB answer (8.7 GB peak). A job (`POST /api/export`) answers 202 at once and runs after the answer, so no limit applies to it.

## Notes

Answers match core's: `tests/parity-*.test.ts` replay every route against what core answered (`tests/golden/answers.json`, recorded from core's own app at `fe50c17d`, the last arra commit that had the routes; with an arra checkout that still has them the same tests ask it live). JSON, downloads and the ZIP are byte for byte. Where they are not, it is one of these, each pinned by a test:

- **422 detail.** A refused body or query answers 422 in core's envelope with the same `property`, `message`, `summary`, `expected` and `found`; TypeBox's long `errors` array is not reproduced. A body that is not valid JSON is the host's bare `400`. The plugin checks the body after arra's token check (arra answers 401 first), core validated first.
- **Hook headers.** arra adds its security headers to a plugin route (#3152); `cache-control`, `etag` and `x-api-version` are not added, and the `{ success, data }` envelope is made by the plugin itself (`ex-http.ts`).
- **Vector stores.** Which collections exist and an import (`POST /api/export/import`) go through `ctx.host.vector` (`models()`, `connect(model).addDocuments`). The host's store has no listing, so a collection dump (`source: vector`, and every section of a markdown job) is asked of arra's own `GET /api/vector/export`, which stays in core with the `exportFormats` registry; a format another plugin registers is found on `GET /api/vector/export/formats`. One pinned difference: an unknown collection name fails the job ("Unknown vector collection") where core's job completed with `[]`. A host that lends a dump (`host.vector.export`) would replace `fetchDump` in `ex-vector.ts`.
- **Raw import bodies.** Arra reads a body before a plugin handler runs, so a raw body with a content type it does not parse (`application/x-ndjson`) used to arrive empty, and the plugin could not read it back (the request is used up, and the parsed value of such a body is the text run through a form decoder: `+`, `%` and `&` already changed). That needed a host change, and SDK 0.2.3 has it: `POST /api/export/import` is declared `rawBody: true`, the handler gets the exact bytes in `ctx.rawBody`, and reads them as core did (`text()`, or `formData()` for multipart). A raw ndjson body is 200 again, as in core (`tests/wire.test.ts`).
- **Tables.** The collection list is the tables of arra's drizzle schema (`ex-tables.json`, 23 at arra `7f88c120`; `export_jobs` is in it, core keeps its schema): a table that left that schema for a plugin (fleet-log's, findings, forum, schedule, the vector engines' `oracle_vector_documents`) is no longer listed, as core's own export no longer listed it. Its rows stay in the database.
- **FTS.** `GET /api/export/documents/oracle_documents` reads `oracle_fts` in one pass; core asked once per document, and a lookup by the UNINDEXED `id` of that virtual table is a full scan (0.4 s each on the live index: 58 hours for the route). The answer is the same (`tests/docs.test.ts`).
- **Same as core, on purpose.** Batch does not scope by tenant; `test-connection` opens the file its body names (read-only, behind the token); jobs live in memory and are gone after a restart; `GET /api/export/stats` counts every table on a worker and keeps the answer 10 minutes; `GET /api/export/collections` reads every table to count it (the Export page uses `/app/collections`, which counts in SQL).

`ex-tables.json` is arra's drizzle schema as data (table names, property keys, how each column decodes): the plugin cannot import drizzle, so it reads rows with SQL and decodes them from this list. `tests/tables.test.ts` fails when the list drifts from the checkout under test, naming the tables added or removed (`introspectDrizzleTables` stays in core), so the next table that moves out of core is one `just tables` and a commit; `just tables` rewrites it.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-export && cd arra-export
just check        # parse every server file, plugin.json is JSON, rebuild the page bundle
just test         # bun test --isolate tests/
just tsc          # type-check (typescript and bun-types come from the arra checkout)
just build-page   # export.page.mjs from page/ (React and @arra/ui stay external); commit the result
```

The tests that run the plugin through arra need a checkout of arra with `node_modules` (SDK 0.2.2 or later): `ARRA_CORE=/path/to/arra-oracle-v3 just test` (default `../arra-oracle-v3`). Without one they print `skip`; CI must check arra out at the commit under test, or those tests prove nothing, and must fail when the skip count is not 0. Core's answers are replayed from `tests/golden/`; to record them again, take an arra that still has `src/routes/export` and SDK 0.2.3 (`fe50c17d` is the last such commit), run `ARRA_CORE=<it> just tables` (the recording must use that arra's table list), then `RECORD_GOLDEN=1 ARRA_CORE=<it> just test`. Two recordings are byte-identical. A replay runs on the table list of the recording (`tests/golden/tables.json`), so a table that later leaves arra's schema changes `ex-tables.json` (the drift test says so) and not the parity tests. `just install` copies the plugin into `~/.arra/plugins/export`.

`plugin-sdk.d.ts` is arra's `docs/sdk/plugin-sdk.d.ts` (SDK 0.2.3), copied: the plugin never imports `@/...`.

Versioning: CalVer `yy.m.d-alpha.HMM`, `just calver` to bump.
