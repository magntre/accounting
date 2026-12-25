import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html } from './html.ts';
import { listPage, signInPage } from './views.ts';

const look = { app: 'Payments', style: '.rows > td { content: "a" }', nonce: 'n0' };

test('what is put into a page is escaped, and other parts of a page are not', () => {
  assert.equal(html`<p title="${`"'<&>`}">${html`<b>${1}</b>`}${[html`<i></i>`, '<']}${false}${undefined}</p>`.text,
    '<p title="&quot;&#39;&lt;&amp;&gt;"><b>1</b><i></i>&lt;</p>');
});

test('the style is put in as written, under the nonce of the answer', () => {
  assert.ok(signInPage(look, []).includes('<style nonce="n0">.rows > td { content: "a" }</style>'));
});

test('the sign-in page offers each provider', () => {
  const page = signInPage(look, [{ name: 'one', label: 'One & Co' }]);
  assert.match(page, /<form method="post" action="\/auth\/signin">/);
  assert.match(page, /name="provider" value="one">Sign in with One &amp; Co</);
  assert.doesNotMatch(page, /role="alert"/);
});

test('a failed sign-in is named, and an unknown code is never repeated', () => {
  assert.match(signInPage(look, [], 'not_linked'), /role="alert">This account is not linked/);
  for (const error of ['<script>', 'toString']) {
    assert.match(signInPage(look, [], error), /role="alert">Signing in did not work/);
  }
});

test('a list shows each name and reference with what is missing', () => {
  const list = { title: 'Payees', column: 'Bank account', missing: 'Not given', more: false };
  const page = listPage(look, { ...list, rows: [{ ref: 'e-1', name: '<Ana>' }] });
  assert.match(page, /<td class="details">&lt;Ana&gt;<\/td><td>e-1<\/td><td class="day">Not given<\/td>/);
  assert.doesNotMatch(page, /Only the first/);
  assert.match(listPage(look, { ...list, rows: [] }), /Nobody yet/);
  assert.match(listPage(look, { ...list, more: true, rows: [{ ref: 'e-1', name: 'Ana' }] }), /Only the first 1 are shown/);
});
