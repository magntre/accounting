import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shownPermissions } from '../../../../libs/api/src/routes.ts';
import { listedAt, menu, sectionAt, visibleMenu } from './menu.ts';

test('every page sits under its section, once, with a permission', () => {
  const paths = menu.flatMap((section) => section.pages.map((page) => page.path));
  assert.equal(new Set(paths).size, paths.length);
  const own: Record<string, string> = { 'settings/journals': 'journals.read', 'settings/report-lines': 'reports.lines.read', 'settings/close': 'books.closes.read', 'settings/gst': 'tax.registration.read', 'settings/unpaid': 'opening.items.add', 'settings/assets': 'assets.read', 'settings/rates': 'rates.read', 'settings/gateways': 'gateways.read', 'settings/payroll': 'payroll.accounts.read', 'settings/invoices': 'sales.invoices.settings.read', 'settings/business': 'books.name.update', 'purchases/pay-runs': 'payroll.runs.read', 'tax/account': 'tax.returns.read', 'reports/compare': 'reports.compare.read', 'reports/cash-months': 'reports.cash_months.read', 'reports/sales-and-spending': 'reports.party_totals.read', 'reports/currency-position': 'reports.fx_position.read', 'reports/year-end': 'reports.year_end.read', 'reports/bank-reconciliation': 'reports.bank_reconciliation.read' };
  for (const permission of Object.values(own)) assert.ok((shownPermissions as readonly string[]).includes(permission), permission);
  for (const section of menu) {
    assert.ok(section.pages.length > 0, section.id);
    for (const page of section.pages) {
      assert.ok(page.path.startsWith(`${section.id}/`), page.path);
      assert.equal(page.permission, own[page.path] ?? `${section.id}.read`, page.path);
    }
  }
});

test('a page without permission is not listed, and an emptied section goes with it', () => {
  const visible = visibleMenu((permission) => permission === 'settings.read');
  assert.deepEqual(visible.map((section) => section.id), ['settings']);
  assert.deepEqual(visible[0]?.pages.map((page) => page.path), ['settings/chart', 'settings/opening', 'settings/assistants']);
});

test('the section of an address is its first segment', () => {
  assert.equal(sectionAt('/bank/lines?line=3')?.id, 'bank');
  assert.equal(sectionAt('/banking'), undefined);
  assert.equal(sectionAt('/'), undefined);
});

test('a page outside the second row marks the one it was reached from', () => {
  assert.equal(listedAt('/overview/refused'), 'overview/summary');
  assert.equal(listedAt('/reports/account-lines?account=1000&to=2026-03-31'), 'reports/trial-balance');
  assert.equal(listedAt('/reports/account-lines?account=1000&back=balance-sheet'), 'reports/balance-sheet');
  assert.equal(listedAt('/reports/account-lines?account=1100&back=owed-by-age'), 'reports/owed-by-age');
  assert.equal(listedAt('/reports/account-lines?account=1100&back=compare'), 'reports/compare');
  assert.equal(listedAt('/reports/customer-statement?date=2026-03-31#Kowhai'), 'reports/owed-by-age');
  assert.equal(listedAt('/reports/account-lines?account=1000&back=bank-reconciliation'), 'reports/bank-reconciliation');
  assert.equal(listedAt('/reports/account-lines?account=4000&since=2025-04-01&back=cash-months'), 'reports/cash-months');
  assert.equal(listedAt('/reports/account-lines?account=4000&since=2025-04-01'), 'reports/profit');
  assert.equal(listedAt('/bank/lines?line=3'), 'bank/lines');
  assert.equal(listedAt('/sales/contacts/new'), 'sales/contacts');
  assert.equal(listedAt('/purchases/contacts/0b9e'), 'purchases/contacts');
  assert.equal(listedAt('/sales/invoices/9f'), 'sales/invoices');
  assert.equal(listedAt('/purchases/bills/9f?from=list'), 'purchases/bills');
  assert.equal(listedAt('/purchases/bills'), 'purchases/bills');
  assert.equal(listedAt('/settings/journals/9f'), 'settings/journals');
  assert.equal(listedAt('/purchases/pay-runs/2026-09'), 'purchases/pay-runs');
  assert.equal(listedAt('/settings/journals/new?from=9f'), 'settings/journals');
});

test('every section has its own colour and pale tint, light and dark', () => {
  const tokens = readFileSync(new URL('../../../../libs/web/src/styles/tokens.css', import.meta.url), 'utf8');
  assert.equal(new Set(menu.map((section) => section.id)).size, menu.length);
  for (const { id } of menu) {
    for (const name of [id, `${id}-pale`]) {
      assert.equal(tokens.match(new RegExp(`--${name}: #[0-9a-f]{6};`, 'g'))?.length, 2, name);
    }
    assert.match(tokens, new RegExp(`\\[data-section='${id}'\\] \\{\\s*--section: var\\(--${id}\\);\\s*--section-pale: var\\(--${id}-pale\\);`), id);
  }
});

test('every page in the menu has a screen', () => {
  const routes = readFileSync(new URL('./page-routes.ts', import.meta.url), 'utf8');
  for (const { path } of menu.flatMap((section) => section.pages)) assert.ok(routes.includes(`'${path}': {`), path);
});

test('a page is listed by its own permission, not by its section', () => {
  const sections = [{ id: 'a', label: 'A', pages: [{ path: 'a/b', label: 'B', permission: 'a.read' }, { path: 'a/c', label: 'C', permission: 'a.other' }] }];
  assert.deepEqual(visibleMenu((permission) => permission === 'a.other', sections)[0]?.pages.map((page) => page.label), ['C']);
});
