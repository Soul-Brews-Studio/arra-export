// The template's hygiene rules: a plugin never imports arra's source, no file is over 250 lines, nothing in a file names a host or a
// secret, and nothing is exported as `default` (the loader falls back to `default` for a handler it cannot find).
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plugin from '../index.ts';
import { root } from './helpers.ts';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.name.startsWith('.') || e.name === 'node_modules' ? [] : e.isDirectory() ? files(join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name]);
const all = files(root);
const code = all.filter((f) => /\.(ts|mjs)$/.test(f) && !f.startsWith('tests/') && !f.startsWith('scripts/'));
const read = (f: string) => readFileSync(join(root, f), 'utf8');

describe('hygiene', () => {
  test('no server file imports arra\'s source (@/ or @tools/)', () => {
    for (const f of code) expect([f, /from ['"]@(tools)?\//.test(read(f))]).toEqual([f, false]);
  });
  test('only tests/ and scripts/ reach for an arra checkout, and only by a path they are given', () => {
    for (const f of code) expect([f, /ARRA_CORE|arra-oracle-v3/.test(read(f))]).toEqual([f, false]);
  });
  test('every ts, mjs, json, md and justfile is at most 250 lines (ex-tables.json and tests/golden/ are recorded data: one entry a line; plugin-sdk.d.ts is generated)', () => {
    for (const f of all.filter((n) => /\.(ts|mjs|json|md|yml)$|(^|\/)justfile$/.test(n))) expect([f, read(f).split('\n').length <= 250 || f === 'ex-tables.json' || f.startsWith('tests/golden/')]).toEqual([f, true]);
  });
  test('no ip address, tailnet name, key or token in any file', () => {
    for (const f of all.filter((n) => !n.startsWith('tests/'))) {
      const text = read(f);
      expect([f, /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(text.replace(/\b0\.0\.\d+\b/g, ''))]).toEqual([f, false]);
      expect([f, /ts\.net|netbird|wireguard|PrivateKey|BEGIN [A-Z ]*PRIVATE/i.test(text)]).toEqual([f, false]);
    }
  });
  test('there is no default export', () => { expect('default' in plugin).toBe(false); });
});
