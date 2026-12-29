import type { Page } from '@playwright/test';
import type { TaxReturnFiling, TaxReturnItem, TaxAccountCheck, TaxReturnPreview, TaxReturnRecord, TaxReturns } from '../../../libs/api/src/routes.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });

const item = (id: string, date: string, code: string, gross: string, tax: string, description: string): TaxReturnItem => ({
  id,
  date,
  code,
  net: money(String(BigInt(gross) - BigInt(tax))),
  tax: money(tax),
  gross: money(gross),
  bankLineId: null,
  description,
  document: null,
});

const boxes = { 5: '1150000', 6: '0', 7: '1150000', 8: '150000', 9: '0', 10: '150000', 11: '18430', 12: '2404', 13: '0', 14: '2404', 15: '147596' };

const preview: TaxReturnPreview = {
  id: '00000000-0000-4000-8000-000000000001',
  period: { start: '2026-01-01', end: '2026-02-28', due: '2026-03-28' },
  currency: 'NZD',
  boxes: Object.fromEntries(Object.entries(boxes).map(([box, amount]) => [box, money(amount)])),
  toPay: money('147596'),
  rounding: money('0'),
  lines: [
    item('a', '2026-01-20', 'standard_sale', '1150000', '150000', 'Direct credit KOWHAI CAFE'),
    { ...item('b', '2026-02-13', 'standard_purchase', '18430', '2404', 'HARBOUR HARDWARE 4471'), bankLineId: 'l1', bankAccountId: '1010' },
  ],
  late: [],
  lateReasons: [],
  unfiled: { count: 0, items: [] },
  unclaimed: [],
  uncodedLines: 2,
  warnings: [],
  unsettled: { count: 0, postings: [] },
  holding: [],
};

export async function standInTax(page: Page): Promise<void> {
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const account: TaxAccountCheck = {
    date: '2026-03-31', account: { code: '2200', name: 'GST' }, balance: nzd('12500'), opening: nzd('0'), dues: nzd('160096'), rounding: nzd('0'), coded: nzd('-147596'), others: [], pending: { ledger: nzd('1500'), documents: nzd('1500'), difference: nzd('0'), unlisted: 0, by: [{ id: 'i', kind: 'invoice', number: 'INV-12', party: 'Example Customer', date: '2026-03-02', amount: nzd('2000') }, { id: 'b', kind: 'bill', number: '7', party: 'Example Supplier', date: '2026-03-20', amount: nzd('-500') }] }, unsettled: { count: 0, postings: [] },
    movements: [{ date: '2026-03-28', entryId: 'e1', bankLineId: 'l', bankAccountId: '1000', description: 'Inland Revenue GST for the two months to February', amount: nzd('-147596') }],
    returns: [{ period: { start: '2026-01-01', end: '2026-02-28' }, toPay: nzd('147596'), difference: nzd('0'), settled: { date: '2026-03-28', entryId: 'e1' } }],
  };
  await page.route('**/api/tax/account?*', (route) => route.fulfill({ json: account }));
  await page.route('**/api/tax/filed-elsewhere', (route) => route.fulfill({ json: { periods: [], next: null, recorded: [] } }));
  await page.route('**/api/tax/returns/preview', (route) => route.fulfill({ json: preview }));
  const { period, boxes: figures } = preview;
  let recorded: TaxReturns = { returns: [], next: period };
  await page.route('**/api/tax/returns/r', (route) => route.fulfill({ json: { ...recorded.returns[0], lines: [...preview.lines, ...Array.from({ length: 200 }, (_, at) => item(`m${at}`, '2026-02-20', 'standard_purchase', '115', '15', `Small purchase ${at}`))], late: [] } }));
  await page.route('**/api/tax/registration', (route) => route.fulfill({ json: { history: [], declined: false, unpaidAccount: null, takeBack: false } }));
  await page.route('**/api/tax/returns', (route) => {
    if (route.request().method() === 'POST') {
      const { filedOn, reference = null, note = null } = route.request().postDataJSON() as TaxReturnFiling;
      recorded = { returns: [{ id: 'r', period, version: 1, state: 'filed', changeOnly: false, requestedOn: null, decidedOn: null, boxes: figures, filedOn, reference, note }], next: null };
    }
    return route.fulfill({ json: recorded });
  });
}

export async function standInAmendment(page: Page): Promise<void> {
  const { period, boxes: figures } = preview;
  const filed = { id: 'r', period, version: 1, state: 'filed' as const, changeOnly: false, requestedOn: null, decidedOn: null, boxes: figures, filedOn: '2026-03-05', reference: null, note: null };
  let request: TaxReturnRecord = { ...filed, id: 'a', version: 2, state: 'requested', filedOn: null, requestedOn: '2026-04-01' };
  const answer = (): TaxReturns => ({ returns: [request, filed], next: null });
  await page.route('**/api/tax/returns/r', (route) => route.fulfill({ json: { ...filed, lines: preview.lines, late: [] } }));
  await page.route('**/api/tax/returns/r/untaken', (route) => route.fulfill({ json: { items: [item('late', '2026-02-20', 'standard_sale', '11500', '1500', 'Late sale')] } }));
  await page.route('**/api/tax/returns/r/amendments', (route) => route.fulfill({ json: answer() }));
  await page.route('**/api/tax/returns/a', (route) => route.fulfill({ json: { ...request, lines: [], late: [] } }));
  await page.route('**/api/tax/returns/a/outcome/plan', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/tax/returns/a/outcome', (route) => {
    request = { ...request, state: 'accepted', decidedOn: '2026-04-09' };
    return route.fulfill({ json: answer() });
  });
}

export async function standInLate(page: Page): Promise<unknown[]> {
  await standInTax(page);
  const asked: unknown[] = [];
  const old = [item('x', '2023-09-04', 'standard_purchase', '23000', '3000', 'TIMBER YARD 0912'), item('y', '2023-10-17', 'standard_purchase', '11500', '1500', 'TOOL SHED 7730')];
  await page.route('**/api/tax/returns/preview', (route) => {
    const { late = [] } = route.request().postDataJSON() as { late?: { reasons?: Record<string, string> }[] };
    asked.push(late);
    const reasons: Record<string, string> = Object.assign({}, ...late.map((each) => each.reasons));
    const items: TaxReturnPreview['late'][number]['items'] = old.map((each) => ({ ...each, included: Boolean(reasons[each.id]), advice: reasons[each.id] ? 'include' : 'reason_needed', ground: reasons[each.id] ?? 'over_two_years' }));
    const json: TaxReturnPreview = { ...preview, late: [{ period: { start: '2023-09-01', end: '2023-10-31', due: '2023-11-28' }, items }], lateReasons: ['no_information', 'price_dispute', 'thought_not_taxable', 'mistake'] };
    return route.fulfill({ json });
  });
  return asked;
}
