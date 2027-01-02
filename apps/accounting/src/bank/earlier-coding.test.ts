import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partsBooked, type Booked, type BookedLine } from './earlier-coding.ts';

const line = (code: string, side: 'debit' | 'credit', amount: string, role: string | null = null, currency = 'NZD'): BookedLine => ({ code, name: code, side, amount, role, currency });
const bank = (amount: string) => line('100', 'credit', amount);
const row = (position: number, code: string, tax: string, gross: string) => ({ position, direction: 'purchase', code, reason: null, supplyInfo: null, tax, gross });
const booked: Booked = { amount: '-1150', currency: 'NZD', home: 'NZD', lines: [], rows: [], documents: [] };

test('a split is read back part by part, the tax going back into its part', () => {
  const lines = [bank('1150'), line('400', 'debit', '750'), line('820', 'debit', '112', 'tax'), line('410', 'debit', '288')];
  const rows = [row(1, 'standard_purchase', '112', '862'), row(2, 'outside', '0', '288')];
  assert.deepEqual(partsBooked({ ...booked, lines, rows }), [
    { account: '400', name: '400', amount: '-862', tax: 'standard_purchase' },
    { account: '410', name: '410', amount: '-288', tax: 'outside' },
  ]);
});

test('a bill paid in part of a line, and the tax that fell due with it, come back as the bill and the rest', () => {
  const lines = [bank('1150'), line('200', 'debit', '1000', 'payable'), line('830', 'debit', '130', 'tax_pending'), line('820', 'credit', '130', 'tax'), line('400', 'debit', '150')];
  const documents = [{ position: 1, id: 'd', kind: 'bill', number: 'HH-1', currency: 'NZD', amount: '1000' }];
  assert.deepEqual(partsBooked({ ...booked, lines, documents }), [
    { document: 'd', kind: 'bill', number: 'HH-1', amount: '-1000' },
    { account: '400', name: '400', amount: '-150' },
  ]);
});

test('a transfer keeps the side it answers, and a foreign line with one part is the whole line', () => {
  const lines = [bank('1150'), line('850', 'debit', '1150', 'transfers')];
  const moved = (answers: string | null) => partsBooked({ ...booked, lines, transfer: { code: '110', name: 'Savings', answers } });
  assert.deepEqual(moved('other'), [{ transfer: '110', name: 'Savings', amount: '-1150', other: 'other' }]);
  assert.deepEqual(moved(null), [{ transfer: '110', name: 'Savings', amount: '-1150' }]);
  const abroad = [line('100', 'credit', '1150', null, 'AUD'), line('120', 'debit', '1150', 'fx_clearing', 'AUD'), line('120', 'credit', '1250', 'fx_clearing'), line('400', 'debit', '1250')];
  assert.deepEqual(partsBooked({ ...booked, currency: 'AUD', lines: abroad }), [{ account: '400', name: '400', amount: '-1150' }]);
  assert.equal(partsBooked({ ...booked, currency: 'AUD', lines: abroad, transfer: { code: '110', name: 'Savings', answers: null } }), undefined);
});

test('money in reads back as money in: a sale with its tax, income without, and an invoice it paid', () => {
  const taken = (lines: BookedLine[], more: Partial<Booked> = {}) => partsBooked({ ...booked, amount: '1150', lines: [line('100', 'debit', '1150'), ...lines], ...more });
  const sale = { ...row(1, 'standard_sale', '150', '1150'), direction: 'sale' };
  assert.deepEqual(taken([line('300', 'credit', '1000'), line('820', 'credit', '150', 'tax')], { rows: [sale] }), [{ account: '300', name: '300', amount: '1150', tax: 'standard_sale' }]);
  assert.deepEqual(taken([line('310', 'credit', '1150')]), [{ account: '310', name: '310', amount: '1150' }]);
  const documents = [{ position: 1, id: 'd', kind: 'invoice', number: 'INV-1', currency: 'NZD', amount: '1150' }];
  assert.deepEqual(taken([line('200', 'credit', '1150', 'receivable')], { documents }), [{ document: 'd', kind: 'invoice', number: 'INV-1', amount: '1150' }]);
});

test('a line in another currency takes its amount from its tax row, not from the home figures', () => {
  const lines = [line('100', 'credit', '1150', null, 'AUD'), line('120', 'debit', '1150', 'fx_clearing', 'AUD'), line('120', 'credit', '1250', 'fx_clearing'), line('400', 'debit', '1087'), line('820', 'debit', '163', 'tax')];
  assert.deepEqual(partsBooked({ ...booked, currency: 'AUD', lines, rows: [row(1, 'standard_purchase', '150', '1150')] }), [{ account: '400', name: '400', amount: '-1150', tax: 'standard_purchase' }]);
});

test('nothing is filled in where the parts cannot be told for certain', () => {
  const documents = [{ position: 1, id: 'd', kind: 'bill', number: 'HH-1', currency: 'AUD', amount: '900' }];
  assert.equal(partsBooked({ ...booked, lines: [bank('1150'), line('200', 'debit', '1150', 'payable')], documents }), undefined);
  assert.equal(partsBooked({ ...booked, lines: [bank('1150'), line('400', 'debit', '1000')] }), undefined);
  const imported = [bank('1150'), line('820', 'debit', '150', 'tax'), line('400', 'debit', '1000')];
  const rows = [row(1, 'import_tax', '150', '150'), row(2, 'standard_purchase', '130', '1000')];
  assert.equal(partsBooked({ ...booked, lines: imported, rows }), undefined);
  const payout = [bank('1150'), line('620', 'credit', '700', 'gateway_clearing', 'USD'), line('400', 'debit', '1150')];
  assert.equal(partsBooked({ ...booked, lines: payout }), undefined);
  const conversion = [bank('1150'), line('120', 'debit', '1150', 'fx_clearing'), line('120', 'credit', '700', 'fx_clearing', 'USD'), line('190', 'debit', '700', null, 'USD')];
  assert.equal(partsBooked({ ...booked, lines: conversion }), undefined);
  const abroad = [line('100', 'credit', '1150', null, 'AUD'), line('120', 'debit', '250', 'fx_clearing', 'AUD'), line('400', 'debit', '270'), line('200', 'debit', '900', 'payable', 'AUD')];
  assert.equal(partsBooked({ ...booked, currency: 'AUD', lines: abroad, documents }), undefined);
});
