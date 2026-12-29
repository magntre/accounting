import { refused, type Refused } from '../../refusal.ts';
import type { Due, EarlierReturn, LateAdvice, Period, ReturnFigures } from '../tax.ts';
import { share } from './rounding.ts';
import { directionOf } from './tax.ts';

export const lateReasons = ['no_information', 'price_dispute', 'thought_not_taxable', 'mistake'];

export const returnBoxes = {
  all: ['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'],
  required: ['5', '11', '15'],
  blank: ['6', '9', '13'],
};

const belowZero = 'Before you file, ask Inland Revenue, or your accountant if you have one, how to show the difference.';

const signs = { sale: 1n, purchase: -1n, none: 0n };

const thresholds = [
  {
    from: '2020-03-23',
    small: 100_000n,
    cap: 1_000_000n,
    percent: 2n,
    toBeConfirmed: 'by Inland Revenue: the percentage is of the output tax of the return that was wrong (TAA s 113A(3B))',
  },
];

function no(code: string, message: string): Refused {
  return refused({ code, message });
}

function raises({ code, tax }: Due): bigint {
  return signs[directionOf(code)!] * tax;
}

function unfit(dues: readonly Due[], earlier?: { currency: string }): Refused | undefined {
  if (dues.some(({ code }) => !directionOf(code))) return no('unknown-tax-code', 'Not a tax code.');
  if ([...dues, ...(earlier ? [earlier] : [])].some(({ currency }) => currency !== 'NZD')) {
    return no('not-built', 'A GST return is worked in New Zealand dollars only.');
  }
  return undefined;
}

export function returnFigures(dues: readonly Due[], before?: ReturnFigures): ReturnFigures | Refused {
  const bad = unfit(dues, before);
  if (bad) return bad;
  const base = before?.boxes ?? {};
  const added = (box: string, codes: string[], value: 'tax' | 'gross') =>
    dues.reduce((sum, due) => (codes.includes(due.code) ? sum + due[value] : sum), base[box] ?? 0n);
  const sales = added('5', ['standard_sale', 'zero_sale'], 'gross');
  const zeroRated = added('6', ['zero_sale'], 'gross');
  const salesTax = share(sales - zeroRated, 3n, 23n);
  const adjustments = added('9', ['input_adjustment', 'bad_debt_recovered'], 'tax');
  const purchases = added('11', ['standard_purchase'], 'gross');
  const purchaseTax = share(purchases, 3n, 23n);
  const credits = added('13', ['import_tax', 'bad_debt'], 'tax');
  const boxes = {
    '5': sales,
    '6': zeroRated,
    '7': sales - zeroRated,
    '8': salesTax,
    '9': adjustments,
    '10': salesTax + adjustments,
    '11': purchases,
    '12': purchaseTax,
    '13': credits,
    '14': purchaseTax + credits,
    '15': salesTax + adjustments - purchaseTax - credits,
  };
  const toPay = boxes['15'];
  const ofDues = dues.reduce((sum, due) => sum + raises(due), 0n);
  const warnings = [
    ...(sales < 0n ? [{ code: 'negative-sales', message: `Refunds are more than sales in box 5. ${belowZero}` }] : []),
    ...(purchases < 0n ? [{ code: 'negative-purchases', message: `Refunds are more than purchases in box 11. ${belowZero}` }] : []),
  ];
  return { currency: 'NZD', boxes, toPay, rounding: toPay - (base['15'] ?? 0n) - ofDues, warnings };
}

function yearsAfter(value: string, years: number): string {
  return `${Number(value.slice(0, 4)) + years}${value.slice(4)}`;
}

export function lateAdvice<T extends Due>(
  dues: readonly T[],
  original: EarlierReturn | undefined,
  current: Period,
  reasonFor: (due: T) => string | undefined = () => undefined,
): LateAdvice<T>[] | Refused {
  const bad = unfit(dues, original);
  if (bad) return bad;
  if (dues.map(reasonFor).some((reason) => reason !== undefined && !lateReasons.includes(reason))) {
    return no('late-reason', `The reason is one of: ${lateReasons.join(', ')}.`);
  }
  const limit = thresholds.findLast(({ from }) => from <= current.start);
  if (!limit) return no('not-built', 'Late items in returns before 23 March 2020 are not built.');
  const total = dues.reduce((sum, due) => (raises(due) > 0n ? sum + raises(due) : sum), original?.carried ?? 0n);

  const raised = (): [LateAdvice<T>['advice'], string] => {
    if (!original) return ['amend', 'no_figures'];
    if (original.toPay <= 0n) return ['amend', 'no_tax_to_pay'];
    if (total <= limit.small) return ['include', 'small'];
    const material = total > limit.cap || total * 100n > original.outputTax * limit.percent;
    return material ? ['amend', 'material'] : ['include', 'not_material'];
  };

  return dues.map((due) => {
    const change = raises(due);
    let [advice, ground]: [LateAdvice<T>['advice'], string] = ['include', 'no_tax'];
    if (change > 0n) [advice, ground] = raised();
    else if (change < 0n && directionOf(due.code) === 'sale') ground = 'correction';
    else if (change < 0n) {
      const belongs = due.belongs ?? due.date;
      const earlier = due.documentDate && due.documentDate < belongs ? due.documentDate : belongs;
      const reason = reasonFor(due);
      if (current.start <= yearsAfter(earlier, 2)) ground = 'within_two_years';
      else if (reason !== undefined) ground = reason;
      else [advice, ground] = ['reason_needed', 'over_two_years'];
    }
    return { due, advice, ground };
  });
}
