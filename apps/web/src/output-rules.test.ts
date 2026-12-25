import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problemsIn } from './output-rules.ts';

const page = '<!doctype html><link rel="stylesheet" href="/styles-1.css"><app-root ngCspNonce="__CSP_NONCE__"></app-root><script src="/main-1.js" type="module"></script>';

test('a page that keeps the content policy has no problems', () => {
  assert.deepEqual(problemsIn('index.html', page), []);
  assert.deepEqual(problemsIn('index.html', page.replace('ngCspNonce', 'ngcspnonce')), []);
});

test('each breach of the content policy is named', () => {
  for (const [addition, problem] of [
    ['<link href="https://fonts.example.test/a.css" rel="stylesheet">', 'loads from another origin'],
    ['<img src="//cdn.example.test/a.png">', 'loads from another origin'],
    ['<link rel="stylesheet" href="/a.css" media="print" onload="this.media=\'all\'">', 'has an inline event handler'],
    ['<script src=https://cdn.example.test/a.js></script>', 'loads from another origin'],
    ['<img srcset="//cdn.example.test/a.png 2x">', 'loads from another origin'],
    ['<link rel=stylesheet href=a.css>', 'loads by a relative address'],
    ['<img/src=https://cdn.example.test/a.png>', 'loads from another origin'],
    ['<img/src=a.png>', 'loads by a relative address'],
    ['<base/href="/">', 'has a base element'],
    ['<img alt="x"onerror="go()">', 'has an inline event handler'],
    ['<img src=" https://cdn.example.test/a.png">', 'loads from another origin'],
    [String.raw`<script src="/\cdn.example.test/a.js"></script>`, 'loads from another origin'],
    ['<iframe src="javascript:go()"></iframe>', 'has a script address'],
    ['<svg/onload=go()>', 'has an inline event handler'],
    ['<base href="/">', 'has a base element'],
    ['<script src="main-2.js"></script>', 'loads by a relative address'],
    ['<style>a{}</style>', 'has an inline style element'],
    ['<p style="color:red">', 'has an inline style attribute'],
    ['<script>go()</script>', 'has an inline script'],
  ]) {
    assert.deepEqual(problemsIn('index.html', page + addition), [`index.html ${problem}`]);
  }
  assert.deepEqual(problemsIn('a.css', '@font-face{src:url(https://fonts.example.test/a.woff2)}'), ['a.css loads from another origin']);
  assert.deepEqual(problemsIn('index.html', '<app-root></app-root>'), ['index.html has no nonce placeholder']);
});

test('a minified import and a scripted image are refused', () => {
  assert.deepEqual(problemsIn('a.css', '@import"https://fonts.example.test/a.css";'), ['a.css loads from another origin']);
  assert.deepEqual(problemsIn('a.svg', '<svg onload="go()"></svg>'), ['a.svg has an inline event handler']);
});
