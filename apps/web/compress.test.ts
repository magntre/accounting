import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

const script = fileURLToPath(new URL('compress.ts', import.meta.url));

test('every text file gets a brotli and a gzip copy, and nothing else does', () => {
  const folder = mkdtempSync(join(tmpdir(), 'packed-'));
  const texts = ['main.js', 'styles.css', 'mark.svg', join('media', 'licence.txt')];
  try {
    mkdirSync(join(folder, 'media'));
    for (const name of [...texts, 'index.html', 'font.woff2']) writeFileSync(join(folder, name), `text of ${name}`);
    execFileSync(process.execPath, [script, folder]);
    for (const name of texts) {
      assert.equal(String(brotliDecompressSync(readFileSync(join(folder, `${name}.br`)))), `text of ${name}`);
      assert.equal(String(gunzipSync(readFileSync(join(folder, `${name}.gz`)))), `text of ${name}`);
    }
    const made = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(br|gz)$/.test(name));
    assert.equal(made.length, texts.length * 2);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
