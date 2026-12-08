// Writes ex-tables.json: arra's drizzle tables (name, and per column its property key, SQL name and decode type), read from a
// checkout of arra. The plugin cannot import drizzle or arra's schema, so it reads rows with plain SQL and decodes them from this
// list; tests/tables-drift.test.ts fails when the list is out of date with the checkout.   Usage: ARRA_CORE=<checkout> bun scripts/gen-tables.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CORE = process.env.ARRA_CORE ?? join(import.meta.dir, '..', '..', 'arra-oracle-v3');

export type ColType = 'int' | 'text' | 'real' | 'json' | 'bool' | 'ts' | 'tsms';
/** `batch: false` marks a table POST /api/export/batch does not list: it reads `@/db/schema.ts` only, the other routes also read audit_log. */
export type TableMeta = { name: string; columns: Array<[key: string, name: string, type: ColType]>; batch?: false };

const TYPES: Record<string, ColType> = { SQLiteInteger: 'int', SQLiteText: 'text', SQLiteReal: 'real', SQLiteTextJson: 'json', SQLiteBoolean: 'bool' };

function typeOf(column: { columnType: string; mode?: string }): ColType {
  if (column.columnType === 'SQLiteTimestamp') return column.mode === 'timestamp_ms' ? 'tsms' : 'ts';
  const type = TYPES[column.columnType];
  if (!type) throw new Error(`column type ${column.columnType} is not handled: teach ex-tables.ts how drizzle decodes it, then list it here`);
  return type;
}

/** The tables core exports, in core's order, from a checkout (dynamic imports: the checkout's own drizzle and tsconfig paths). */
export async function readCoreTables(core = CORE): Promise<TableMeta[]> {
  const drizzle = await import(join(core, 'node_modules/drizzle-orm/index.js'));
  const { introspectDrizzleTables } = await import(join(core, 'src/cli/commands/backup.ts'));
  const schema = await import(join(core, 'src/db/schema.ts'));
  const inSchema = new Set((Object.values(schema) as object[]).filter((value) => drizzle.isTable(value)).map((table) => drizzle.getTableName(table)));
  return introspectDrizzleTables().map((table: object) => ({
    name: drizzle.getTableName(table),
    ...(inSchema.has(drizzle.getTableName(table)) ? {} : { batch: false as const }),
    columns: Object.entries(drizzle.getTableColumns(table) as Record<string, { name: string; columnType: string; mode?: string }>)
      .map(([key, column]) => [key, column.name, typeOf(column)]),
  }));
}

if (import.meta.main) {
  const tables = await readCoreTables();
  const text = `[\n${tables.map((table) => `  ${JSON.stringify(table)}`).join(',\n')}\n]\n`;
  writeFileSync(join(import.meta.dir, '..', 'ex-tables.json'), text);
  console.log(`ex-tables.json: ${tables.length} tables, ${tables.reduce((n, t) => n + t.columns.length, 0)} columns`);
}
