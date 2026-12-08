// ex-tables.ts: arra's tables read with plain SQL. The table list and each column's decode rule come from ex-tables.json, which
// scripts/gen-tables.ts writes from arra's drizzle schema (tests/tables-drift.test.ts keeps it honest). A row comes back as the
// object drizzle's select() makes: property keys in schema order, a timestamp as a Date, a boolean as true/false, json parsed.
import type { Sql } from './ex-db.ts';
import tableList from './ex-tables.json';

export type ColType = 'int' | 'text' | 'real' | 'json' | 'bool' | 'ts' | 'tsms';
export type TableMeta = { name: string; columns: Array<[key: string, name: string, type: ColType]>; batch?: false };
export type Row = Record<string, unknown>;

const shipped = tableList as TableMeta[];
export const TABLES: TableMeta[] = [...shipped];
let byName = new Map(TABLES.map((table) => [table.name, table]));
/** Tests: run with another table list (null: the shipped one). The parity tests replay answers core gave with the list it had then. */
export function useTables(next: TableMeta[] | null): void {
  TABLES.splice(0, TABLES.length, ...(next ?? shipped));
  byName = new Map(TABLES.map((table) => [table.name, table]));
}

export const tableNames = (): string[] => TABLES.map((table) => table.name);
export const findTable = (name: string): TableMeta | undefined => byName.get(name);
export const quote = (value: string, mark = '"'): string => `${mark}${value.replaceAll(mark, mark + mark)}${mark}`;
export const isMissingTable = (error: unknown): boolean => /\bno such table\s*:/i.test(String(error instanceof Error ? error.message : error));

const tenantColumn = (table: TableMeta): string | undefined => table.columns.find(([key]) => key === 'tenantId')?.[1];

function decode(type: ColType, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (type === 'ts') return new Date((value as number) * 1000);
  if (type === 'tsms') return new Date(value as number);
  if (type === 'bool') return Number(value) === 1;
  if (type === 'json') return JSON.parse(value as string);
  return value;
}

/** SELECT of every column in schema order, limited to `tenant` when the table has a tenant column (core's tenantWhereFor). */
export function selectRows(sqlite: Sql, table: TableMeta, tenant?: string): Row[] {
  const list = table.columns.map(([, name], i) => `${quote(name)} AS c${i}`).join(', ');
  const column = tenantColumn(table);
  const where = tenant && column ? ` WHERE ${quote(column)} = ?` : '';
  try {
    const rows = sqlite.query(`SELECT ${list} FROM ${quote(table.name)}${where}`).all(...(where ? [tenant!] : [])) as Row[];
    return rows.map((raw) => Object.fromEntries(table.columns.map(([key, , type], i) => [key, decode(type, raw[`c${i}`])])));
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

/** SELECT count(*) AS n FROM "<table>", limited to the tenant when the table has a tenant column (core's countQuery). */
export function countQuery(table: TableMeta, tenant?: string): string {
  const column = tenantColumn(table);
  const where = tenant && column ? ` WHERE ${quote(column)} = ${quote(tenant, "'")}` : '';
  return `SELECT count(*) AS n FROM ${quote(table.name)}${where}`;
}

export function countRows(sqlite: Sql, table: TableMeta, tenant?: string): number {
  try { return Number((sqlite.query(countQuery(table, tenant)).get() as { n?: number } | null)?.n ?? 0); }
  catch (error) { if (isMissingTable(error)) return 0; throw error; }
}
