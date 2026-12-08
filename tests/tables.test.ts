// ex-tables.json against arra's drizzle schema: the list has not drifted, rows decode as drizzle decodes them (every column type, with a
// row in every table), and the size query of ex-stats.ts is core's, text for text and number for number.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { buildWorld, type World } from './core-app.ts';
import { CORE, hasCore } from './helpers.ts';
import { exportSizeQuery } from '../ex-stats.ts';
import { normalizeRecords } from '../ex-format.ts';
import { selectRows, TABLES, tableNames } from '../ex-tables.ts';
import { readCoreTables } from '../scripts/gen-tables.ts';

let w: World;
let core: { db: any; tables: any[]; getTableName: (t: object) => string; sizeQuery: (t: object) => string };
beforeAll(async () => {
  if (!hasCore) return;
  w = await buildWorld();
  const drizzle = await import(join(CORE, 'node_modules/drizzle-orm/index.js'));
  const backup = await import(join(CORE, 'src/cli/commands/backup.ts'));
  const stats = await import(join(CORE, 'src/routes/export/stats.ts'));
  const dbMod = await import(join(CORE, 'src/db/index.ts'));
  core = { db: dbMod.db, tables: backup.introspectDrizzleTables(), getTableName: drizzle.getTableName, sizeQuery: stats.exportSizeQuery };
  fill(w.sqlite);
  // menu_items arrives seeded with plain 0/1 flags; a 2 tells `Number(v) === 1` (drizzle) from `Boolean(v)`
  w.sqlite.run('UPDATE menu_items SET enabled = 2, hidden = 1 WHERE rowid = (SELECT min(rowid) FROM menu_items)');
});
afterAll(() => w?.cleanup());

/** One row per table, a value of the right kind in every column (foreign keys are off on this handle). */
function fill(sqlite: Database): void {
  for (const table of TABLES) {
    const info = sqlite.query(`PRAGMA table_info("${table.name}")`).all() as Array<{ name: string; type: string; pk: number }>;
    if (info.length === 0) continue;   // a table core creates later (oracle_vector_documents): absent here, and read as []
    const before = (sqlite.query(`SELECT count(*) AS n FROM "${table.name}"`).get() as { n: number }).n;
    if (before > 0) continue;
    const values = info.map((c) => (/INT/i.test(c.type) ? 1_700_000_123 : /REAL|FLOA|DOUB/i.test(c.type) ? 1.5 : /^\{|json/i.test(c.name) || c.name === 'metadata' || c.name === 'child_trace_ids' ? '{"a":[1,2]}' : `v-${c.name}`));
    sqlite.query(`INSERT OR IGNORE INTO "${table.name}" (${info.map((c) => `"${c.name}"`).join(', ')}) VALUES (${info.map(() => '?').join(', ')})`).run(...values);
  }
}

describe.skipIf(!hasCore)('ex-tables.json is arra\'s schema', () => {
  test('no drift: the file equals what the checkout\'s drizzle schema gives (run `just tables` to refresh)', async () => {
    expect(TABLES).toEqual(JSON.parse(JSON.stringify(await readCoreTables(CORE))));
  });

  const missing = () => TABLES.filter((t) => (w.sqlite.query(`PRAGMA table_info("${t.name}")`).all() as unknown[]).length === 0).map((t) => t.name);

  test('every table is listed in core\'s order; each table that exists has a row in this fixture', () => {
    expect(tableNames()).toEqual(core.tables.map((t) => core.getTableName(t)));
    for (const table of TABLES.filter((t) => !missing().includes(t.name))) expect([table.name, (w.sqlite.query(`SELECT count(*) AS n FROM "${table.name}"`).get() as { n: number }).n > 0]).toEqual([table.name, true]);
  });

  test('a table that does not exist reads as no rows (core: isMissingTableError)', () => {
    expect(missing()).toContain('oracle_vector_documents');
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

  test('the size query is core\'s text and gives core\'s numbers', () => {
    for (const table of core.tables) {
      const meta = TABLES.find((t) => t.name === core.getTableName(table))!;
      if (missing().includes(meta.name)) { expect(exportSizeQuery(meta)).toBe(core.sizeQuery(table)); continue; }
      expect(exportSizeQuery(meta)).toBe(core.sizeQuery(table));
      expect(w.sqlite.query(exportSizeQuery(meta)).get()).toEqual(w.sqlite.query(core.sizeQuery(table)).get() as object);
    }
  });
});
