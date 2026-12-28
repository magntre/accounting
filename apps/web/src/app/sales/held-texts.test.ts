import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { heldWords, reasonWords } from './held-texts.ts';

const union = (file: string, name: string) => {
  const source = readFileSync(new URL(`../../../../accounting/src/invoices/${file}`, import.meta.url), 'utf8');
  const [, members = ''] = new RegExp(`export type ${name} =([^;]+);`).exec(source) ?? [];
  return [...members.matchAll(/'([A-Z_]+)'/g)].map(([, reason]) => reason!);
};

test('every reason the server holds an invoice for has words', () => {
  const reasons = [...union('delivery.ts', 'HeldReason'), ...union('intake.ts', 'BookReason'), ...union('intake.ts', 'IntakeReason')];
  assert.ok(reasons.length > 15);
  assert.deepEqual(reasons.filter((reason) => !/^[A-Z][^_]{10,}\.$/.test(reasonWords(reason)) || reasonWords(reason).includes(reason)), []);
});

test('a held change to a booked invoice says what to enter before dismissing it', () => {
  assert.match(reasonWords('CHANGED'), /enter a credit note for the difference on the invoice, unless it is there already, then Dismiss this\.$/);
  assert.match(reasonWords('PAYMENT_REMOVED'), /credit note for the whole invoice and record the refund on it, unless they are there already/);
  assert.match(reasonWords('CREDIT_NOT_SUPPORTED'), /enter the same credit note on it.*unless they are there already/);
});

test('a gateway with no account is named with its currency, each once', () => {
  const held = (...gateways: { gateway: string; currency: string }[]) => ({ reason: 'UNKNOWN_GATEWAY', booked: false, dismissable: true, gateways });
  const wire = { gateway: 'wire', currency: 'USD' };
  assert.match(heldWords(held(wire)), /^A payment came through the gateway code wire, in USD, which has no account here yet\./);
  assert.match(heldWords(held(wire), held(wire, { gateway: 'card', currency: 'NZD' })), /yet: wire in USD, card in NZD\. Give each one in Settings, Payment gateways,/);
  assert.equal(heldWords(held()), reasonWords('UNKNOWN_GATEWAY'));
});
