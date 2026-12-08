// readOracleV2Documents on a database with FTS rows (the parity worlds have none): the content of a document is its FTS rows' distinct
// texts in rowid order, joined; concepts fall back to the FTS ones; a document with no FTS row keeps its own text. FTS is read in one pass,
// not once per document (a lookup by the UNINDEXED id of a virtual table is a full scan: 0.4 s each on the 524k-document live index).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readOracleV2Documents } from '../ex-docs.ts';
import { useTempDb } from './fixture.ts';

let fx: ReturnType<typeof useTempDb>;
let scans: string[];
beforeAll(() => {
  fx = useTempDb();
  fx.db.run(`INSERT INTO oracle_documents (id, type, source_file, concepts, created_at, indexed_at, tenant_id) VALUES
    ('d1', 'a', 'a.md', NULL, 1, 2, 'default'), ('d2', 'a', 'b.md', '["kept"]', 1, 2, 'acme'), ('d3', 'a', 'c.md', '[]', 1, 2, 'default')`);
  fx.db.run(`INSERT INTO oracle_fts (id, content, concepts) VALUES ('d1', 'first', 'x y'), ('d2', 'solo', ''), ('d1', 'second', 'z'), ('d1', 'first', ''), ('gone', 'orphan', '')`);
});
afterAll(() => fx.done());

const counted = () => { scans = []; return { query: (sql: string) => { scans.push(sql); return fx.db.query(sql); } } as unknown as Parameters<typeof readOracleV2Documents>[0]; };

describe('readOracleV2Documents', () => {
  test('content is the distinct FTS texts in rowid order; concepts fall back to the first FTS row that has them', () => {
    const docs = readOracleV2Documents(counted());
    expect(docs.map((d) => [d.id, d.content, d.concepts])).toEqual([['d1', 'first\n\n---\n\nsecond', ['x', 'y']], ['d2', 'solo', ['kept']], ['d3', '', []]]);
  });
  test('the FTS table is scanned once for any number of documents, and not at all for an export with no documents', () => {
    readOracleV2Documents(counted());
    expect(scans.filter((q) => /FROM "oracle_fts"/.test(q) && /SELECT/.test(q) && !/PRAGMA/.test(q)).length).toBe(1);
    readOracleV2Documents(counted(), 'nobody');
    expect(scans.filter((q) => /FROM "oracle_fts"/.test(q) && !/PRAGMA/.test(q)).length).toBe(0);
  });
  test('a tenant reads only its documents', () => {
    expect(readOracleV2Documents(counted(), 'acme').map((d) => d.id)).toEqual(['d2']);
  });
});
