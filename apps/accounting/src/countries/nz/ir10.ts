import type { YearEndForm } from '../report.ts';

const each = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => ({ box: String(from + at) }));
const numbers = (from: number, to: number) => each(from, to).map(({ box }) => box);
const total = (box: string, name: string, sum: readonly string[]) => ({ box, name, sum });
const unfilled = (box: string, name: string) => ({ box, name, unfilled: true });
const typed = (box: string, name: string, typed: 'signed' | 'positive') => ({ box, name, typed });

export const ir10: YearEndForm = {
  name: 'IR10',
  edition: 'March 2026',
  boxes: [
    ...each(2, 4),
    { box: '5', turned: true },
    total('6', 'Gross profit', ['2', '-3', '-4', '5']),
    ...each(7, 10),
    total('11', 'Total income', numbers(6, 10)),
    ...each(12, 24),
    total('25', 'Total expenses', numbers(12, 24)),
    typed('26', 'Exceptional items', 'positive'),
    total('27', 'Net profit or loss before tax', ['11', '-25', '26']),
    typed('28', 'Tax adjustments', 'signed'),
    { ...total('29', 'Taxable profit or loss for the year', ['27', '28']), needs: '28' },
    ...each(30, 42),
    total('43', 'Total assets', numbers(30, 42)),
    ...each(44, 47),
    total('48', 'Total current liabilities', numbers(44, 47)),
    ...each(49, 49),
    total('50', 'Total liabilities', ['48', '49']),
    { box: '51', section: 'equity' },
    typed('52', 'Tax depreciation', 'positive'),
    typed('53', 'Untaxed realised gains and receipts', 'positive'),
    typed('54', 'Additions to fixed assets', 'positive'),
    typed('55', 'Disposals of fixed assets', 'positive'),
    typed('56', 'Dividends paid', 'positive'),
    typed('57', 'Drawings', 'positive'),
    unfilled('58', 'Current account year-end balances'),
    typed('59', 'Tax-deductible loss on disposal of fixed assets', 'positive'),
    typed('60', 'Total value of Investment Boost assets being claimed', 'positive'),
  ],
  additions: { box: '54', of: numbers(33, 38) },
  paid: ['56', '57'],
  depreciation: '13',
  wearing: [...numbers(33, 35), '38'],
  owners: '58',
  exceptional: {
    box: '26',
    from: [...numbers(2, 5), ...numbers(7, 10), ...numbers(12, 24)],
    costs: ['3', '4', ...numbers(12, 24)],
  },
  checks: { profit: '27', assets: '43', liabilities: '50', equity: '51' },
};
