import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countries } from '../countries/countries.ts';
import { usualByAccount, type Uncoded } from './usual-taxes.ts';

const country = countries.find(({ code }) => code === 'NZ')!;

const account = (code: string, reportLine: string, more: Partial<Uncoded> = {}) => ({ code, name: `Account ${code}`, type: 'expense', reportLine, added: false, lineSet: false, ...more });
const found = (uncoded: Uncoded[], moneyIn = false) => [...usualByAccount(country, uncoded, moneyIn)].map(([code, { tax }]) => [code, tax]);

test('wages, drawings, interest, dividends and Inland Revenue have a usual code, sales and expenses none', () => {
  const lines = ['salaries', 'associated_remuneration', 'drawings', 'income_tax', 'tax_payable', 'interest_expense', 'interest_received', 'dividends_received', 'dividends_paid'];
  assert.deepEqual(found(lines.map((line) => account(line, line))).map(([, tax]) => tax), ['outside', 'outside', 'outside', 'outside', 'outside', 'exempt', 'exempt', 'exempt', 'exempt']);
  assert.deepEqual(found(['sales', 'purchases', 'other_expenses', 'equity', 'current_account_liability'].map((line) => account(line, line))), []);
});

test('money coming in on a wages account proposes nothing, and a refund of interest is still exempt', () => {
  assert.deepEqual(found([account('1', 'salaries'), account('2', 'associated_remuneration'), account('3', 'interest_expense'), account('4', 'drawings')], true), [['3', 'exempt'], ['4', 'outside']]);
});

test('an added account on the line only because the name suggested it proposes nothing', () => {
  const wages = { name: 'Casual wages', added: true };
  assert.deepEqual(found([account('1', 'salaries', wages)]), []);
  assert.deepEqual(found([account('1', 'salaries', { ...wages, lineSet: true }), account('2', 'salaries', { name: 'Crew', added: true }), account('3', 'salaries', { name: 'Casual wages' })]), [['1', 'outside'], ['2', 'outside'], ['3', 'outside']]);
});

test('every usual code is one the country has, on a report line it has', () => {
  const codes = new Set(country.tax.codes({ registered: true, basis: 'payments', filingMonths: 2, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }).map(({ code }) => code));
  const lines = new Set(country.reportLines.lines.map(({ key }) => key));
  assert.deepEqual(Object.entries(country.usualTaxes).filter(([line, { tax }]) => !lines.has(line) || !codes.has(tax)), []);
});
