// ex-tables.json against arra's drizzle schema: the list has not drifted, rows decode as drizzle decodes them (every column type, with a
// row in every table), and the size query of ex-stats.ts is core's, text for text and number for number.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { buildWorld, type World } from './core-app.ts';
import { RECORD } from './golden.ts';
import { CORE, coreHasExport, hasCore } from './helpers.ts';
import { exportSizeQuery } from '../ex-stats.ts';
import { normalizeRecords } from '../ex-format.ts';
import { selectRows, TABLES, tableNames } from '../ex-tables.ts';
import { readCoreTables } from '../scripts/gen-tables.ts';

const SIZES = join(import.meta.dir, 'golden', 'size-queries.json');
let w: World;
let core: { db: any; tables: any[]; getTableName: (t: object) => string; sizeQuery: (t: object) => string };
beforeAll(async () => {
  if (!hasCore) return;
  w = await buildWorld('tables', { realTables: true });
  const drizzle = await import(join(CORE, 'node_modules/drizzle-orm/index.js'));
  const backup = await import(join(CORE, 'src/cli/commands/backup.ts'));
  const stats = coreHasExport ? await import(join(CORE, 'src/routes/export/stats.ts')) : undefined;
  const dbMod = await import(join(CORE, 'src/db/index.ts'));
  core = { db: dbMod.db, tables: backup.introspectDrizzleTables(), getTableName: drizzle.getTableName, sizeQuery: stats?.exportSizeQuery };
  fill(w.sqlite);
  // menu_items arrives seeded with plain 0/1 flags; a 2 tells `Number(v) === 1` (drizzle) from `Boolean(v)`
  w.sqlite.run('UPDATE menu_items SET enabled = 2, hidden = 1 WHERE rowid = (SELECT min(rowid) FROM menu_items)');
});
afterAll(() => w?.cleanup());

/** One row per table, a value of the right kind in every column (foreign keys are off on this handle). */
function fill(sqlite: Database): void {
  for (const table of TABLES) {
    const info = sqlite.query(`PRAGMA table_info("${table.name}")`).all() as Array<{ name: string; type: string; pk: number }>;
    if (info.length === 0) continue;   // a table core creates later, or one that left for a plugin: absent here, and read as []
    const before = (sqlite.query(`SELECT count(*) AS n FROM "${table.name}"`).get() as { n: number }).n;
    if (before > 0) continue;
    const values = info.map((c) => (/INT/i.test(c.type) ? 1_700_000_123 : /REAL|FLOA|DOUB/i.test(c.type) ? 1.5 : /^\{|json/i.test(c.name) || c.name === 'metadata' || c.name === 'child_trace_ids' ? '{"a":[1,2]}' : `v-${c.name}`));
    sqlite.query(`INSERT OR IGNORE INTO "${table.name}" (${info.map((c) => `"${c.name}"`).join(', ')}) VALUES (${info.map(() => '?').join(', ')})`).run(...values);
  }
}

describe.skipIf(!hasCore)('ex-tables.json is arra\'s schema', () => {
  // Always against the checkout under test, never a frozen list: a table that moves out to a plugin (or into core) fails here with its name,
  // and `just tables` is the whole fix. The parity tests are not touched by it: they replay on golden/tables.json.
  test('no drift: the file equals what the checkout\'s drizzle schema gives (run `just tables` to refresh)', async () => {
    const now = JSON.parse(JSON.stringify(await readCoreTables(CORE))) as typeof TABLES;
    const names = (list: typeof TABLES) => list.map((t) => t.name);
    expect({ added: names(now).filter((n) => !tableNames().includes(n)), removed: tableNames().filter((n) => !names(now).includes(n)) }).toEqual({ added: [], removed: [] });
    expect(TABLES).toEqual(now);
  });

  const missing = () => TABLES.filter((t) => (w.sqlite.query(`PRAGMA table_info("${t.name}")`).all() as unknown[]).length === 0).map((t) => t.name);

  test('every table is listed in core\'s order; each table that exists has a row in this fixture', () => {
    expect(tableNames()).toEqual(core.tables.map((t) => core.getTableName(t)));
    for (const table of TABLES.filter((t) => !missing().includes(t.name))) expect([table.name, (w.sqlite.query(`SELECT count(*) AS n FROM "${table.name}"`).get() as { n: number }).n > 0]).toEqual([table.name, true]);
  });

  test('a table that does not exist reads as no rows (core: isMissingTableError)', () => {
    // a name no schema will ever have, so the test does not depend on which table core creates late or has handed to a plugin
    const ghost = { name: 'arra_export_no_such_table', columns: [['id', 'id', 'text'], ['n', 'n', 'int']] } as (typeof TABLES)[number];
    expect((w.sqlite.query(`PRAGMA table_info("${ghost.name}")`).all() as unknown[]).length).toBe(0);
    expect(selectRows(w.sqlite, ghost)).toEqual([]);
    expect(selectRows(w.sqlite, ghost, 'some-tenant')).toEqual([]);
    for (const name of missing()) expect(selectRows(w.sqlite, TABLES.find((t) => t.name === name)!)).toEqual([]);
  });

  test('rows decode as drizzle decodes them, key order and types included, for all tables', () => {
    for (const table of core.tables) {
      const name = core.getTableName(table);
      if (missing().includes(name)) continue;
      const meta = TABLES.find((t) => t.name === name)!;
      const expected = core.db.select().from(table).all();
      const got = selectRows(w.sqlite, meta);
      expect([name, got]).toEqual([name, expected]);
      expect([name, JSON.stringify(normalizeRecords(got))]).toEqual([name, JSON.stringify(normalizeRecords(expected))]);
    }
  });

  // Core's size query (src/routes/export/stats.ts exportSizeQuery) and what it gave on this fixture are recorded in golden/size-queries.json
  // (RECORD_GOLDEN=1 against a checkout that has it), so the test outlives core's copy.
  test('the size query is core\'s text and gives core\'s numbers', () => {
    const recorded = coreHasExport ? undefined : JSON.parse(readFileSync(SIZES, 'utf8')) as Record<string, { query: string; row: object | null }>;
    const out: Record<string, { query: string; row: object | null }> = {};
    for (const table of core.tables) {
      const meta = TABLES.find((t) => t.name === core.getTableName(table))!;
      const query = recorded ? recorded[meta.name]!.query : core.sizeQuery(table);
      expect(exportSizeQuery(meta)).toBe(query);
      if (missing().includes(meta.name)) { out[meta.name] = { query, row: null }; continue; }
      const row = w.sqlite.query(exportSizeQuery(meta)).get() as object;
      expect(row).toEqual((recorded ? recorded[meta.name]!.row : w.sqlite.query(query).get()) as object);
      out[meta.name] = { query, row };
    }
    if (RECORD && coreHasExport) writeFileSync(SIZES, `{\n${Object.entries(out).map(([name, v]) => `${JSON.stringify(name)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
  });
});
