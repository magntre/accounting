import { dayAfter, isDate } from '../../dates.ts';
import { refused, type Refused } from '../../refusal.ts';
import { share } from './rounding.ts';

const toCent = share;

const boostFrom = '2025-05-22';
const boostPercent = 20n;
const fullRate = 10_000n;

export type Asset = {
  building: boolean;
  available: string;
  cost: bigint;
  method: 'diminishing_value' | 'straight_line';
  rate: string;
  businessUse?: string;
  start: { claimBoost: boolean } | { at: string; taxValue: bigint; boostToDate: bigint };
  disposal?: { date: string; proceeds: bigint };
};

export type Sale = { taxValue: bigint; proceeds: bigint; recovered: bigint; gain: bigint; loss: bigint };

export type AssetYear = {
  opening: bigint;
  boost: bigint;
  depreciation: bigint;
  closing: bigint;
  boostToDate: bigint;
  sale?: Sale;
};

const messages = {
  invalid_date: 'a date is not a calendar date',
  invalid_rate: 'the rate is a percentage from 0 to 100 with at most two decimals',
  invalid_amount: 'an amount does not fit the cost of the asset',
  invalid_business_use: 'the business use is a percentage from 0 to 100 with at most two decimals',
  private_use: 'private use of an asset is not supported yet',
  boost_too_early: 'Investment Boost starts with assets first available on 22 May 2025',
  not_a_year_end: 'a year ends on the last day of a month, the same month every year',
  available_after_register: 'an asset brought over was available for use by the date it was brought over at',
  before_register: 'the year is not after the date the asset was brought over at',
  disposed_earlier: 'the asset was disposed of before this year',
  disposed_before_available: 'the asset was disposed of before it was available for use',
  boost_sold_first_year: 'Investment Boost on an asset disposed of in its first year is not supported',
  building_sale: 'depreciation on a building in the year of its sale is not supported',
  building_loss: 'a loss on a building is not supported',
};

export type AssetRefusal = keyof typeof messages;

const no = (code: AssetRefusal, column?: string) => refused({ code, message: messages[code], column });

const monthOf = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

const isYearEnd = (date: string) => isDate(date) && dayAfter(date).endsWith('-01');

function hundredths(rate: string): bigint | undefined {
  const [, whole, part = ''] = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(rate) ?? [];
  const value = whole === undefined ? undefined : BigInt(whole) * 100n + BigInt(part.padEnd(2, '0'));
  return value === undefined || value > fullRate ? undefined : value;
}

type Fault = [code: AssetRefusal, column: string];

function registerFault(available: string, cost: bigint, start: Extract<Asset['start'], { at: string }>, yearEnd: string): Fault | undefined {
  const { at, taxValue, boostToDate } = start;
  if (!isYearEnd(at) || monthOf(at) % 12 !== monthOf(yearEnd) % 12) return ['not_a_year_end', 'start.at'];
  if (available > at) return ['available_after_register', 'available'];
  if (boostToDate < 0n || boostToDate > cost) return ['invalid_amount', 'start.boostToDate'];
  if (taxValue < 0n || taxValue > cost - boostToDate) return ['invalid_amount', 'start.taxValue'];
  return at < yearEnd ? undefined : ['before_register', 'yearEnd'];
}

function fault({ available, cost, businessUse = '100', start, disposal }: Asset, yearEnd: string): Fault | undefined {
  if (!isDate(available)) return ['invalid_date', 'available'];
  if (disposal && !isDate(disposal.date)) return ['invalid_date', 'disposal.date'];
  if (!isYearEnd(yearEnd)) return ['not_a_year_end', 'yearEnd'];
  if (cost <= 0n) return ['invalid_amount', 'cost'];
  if (disposal && disposal.proceeds < 0n) return ['invalid_amount', 'disposal.proceeds'];
  const use = hundredths(businessUse);
  if (use === undefined) return ['invalid_business_use', 'businessUse'];
  if (use !== fullRate) return ['private_use', 'businessUse'];
  if (disposal && disposal.date < available) return ['disposed_before_available', 'disposal.date'];
  if ('at' in start) return registerFault(available, cost, start, yearEnd);
  return start.claimBoost && available < boostFrom ? ['boost_too_early', 'available'] : undefined;
}

function sold(cost: bigint, value: bigint, proceeds: bigint): Sale {
  const over = proceeds - value;
  const claimed = cost - value;
  return {
    taxValue: value,
    proceeds,
    recovered: over < 0n ? 0n : over < claimed ? over : claimed,
    gain: proceeds > cost ? proceeds - cost : 0n,
    loss: over < 0n ? -over : 0n,
  };
}

export function assetYear(asset: Asset, yearEnd: string): AssetYear | Refused<AssetRefusal> {
  const problem = fault(asset, yearEnd);
  if (problem) return no(...problem);
  const rate = hundredths(asset.rate);
  if (rate === undefined) return no('invalid_rate', 'rate');

  const { building, available, cost, method, start, disposal } = asset;
  const end = monthOf(yearEnd);
  const first = monthOf(available);
  const disposed = disposal ? monthOf(disposal.date) : Infinity;
  if (disposed <= end - 12) return no('disposed_earlier');

  const carried = 'at' in start ? start : undefined;
  const claim = 'claimBoost' in start && start.claimBoost;
  const boost = carried ? carried.boostToDate : claim ? toCent(cost, boostPercent, 100n) : 0n;
  const from = carried ? monthOf(carried.at) + 12 : end - 12 * Math.floor((end - first) / 12);

  let value = carried ? carried.taxValue : cost;
  let year: AssetYear = { opening: value, boost: 0n, depreciation: 0n, closing: value, boostToDate: carried ? boost : 0n };
  for (let last = from; last <= end; last += 12) {
    const firstYear = !carried && last - 12 < first;
    const sale = disposed <= last ? disposal : undefined;
    if (sale && firstYear && claim) return no('boost_sold_first_year');
    if (sale && building && rate > 0n) return no('building_sale');
    const boosted = firstYear ? boost : 0n;
    const base = method === 'straight_line' ? cost - boost : value - boosted;
    const months = BigInt(Math.min(12, last - first + 1));
    const due = sale ? 0n : toCent(base, rate * months, fullRate * 12n);
    const depreciation = due < value - boosted ? due : value - boosted;
    const closing = value - boosted - depreciation;
    year = { opening: value, boost: boosted, depreciation, closing, boostToDate: boost };
    if (sale) {
      if (building && sale.proceeds < closing) return no('building_loss');
      return { ...year, closing: 0n, sale: sold(cost, closing, sale.proceeds) };
    }
    value = closing;
  }
  return year;
}
