import { dayAfter, isDate } from '../../dates.ts';
import { refused, type Refused } from '../../refusal.ts';
import type { Asset, AssetYear, Sale } from '../assets.ts';
import { share } from './rounding.ts';

export type { Asset, AssetYear, Sale };

const boostFrom = '2025-05-22';
const boostPercent = 20n;
const fullRate = 10_000n;

const messages = {
  invalid_date: 'a date is not a calendar date',
  invalid_rate: 'the rate is a percentage from 0 to 100 with at most two decimals',
  invalid_amount: 'an amount does not fit the cost of the asset',
  invalid_business_use: 'the business use is a percentage from 0 to 100 with at most two decimals',
  boost_not_in_business: 'Investment Boost on an asset not available for the business in its first year is not supported',
  claimed_to_date_needed: 'part of the use was private: give the depreciation claimed to date on this asset',
  part_business_gain: 'a gain on a part-business asset with Investment Boost, sold before any depreciation, is not supported',
  boost_too_early: 'Investment Boost starts with assets first available on 22 May 2025',
  not_a_year_end: 'a year ends on the last day of a month, each within two years of the one before',
  available_after_register: 'an asset brought over was available for use by the date it was brought over at',
  before_register: 'the year is not after the date the asset was brought over at',
  disposed_earlier: 'the asset was disposed of before this year',
  disposed_before_available: 'the asset was disposed of before it was available for use',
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

function registerFault(available: string, cost: bigint, start: Extract<Asset['start'], { at: string }>, firstEnd: string): Fault | undefined {
  const { at, taxValue, boostToDate, claimedToDate = 0n } = start;
  if (!isYearEnd(at)) return ['not_a_year_end', 'start.at'];
  if (available > at) return ['available_after_register', 'available'];
  if (boostToDate < 0n || boostToDate > cost) return ['invalid_amount', 'start.boostToDate'];
  if (taxValue < 0n || taxValue > cost - boostToDate) return ['invalid_amount', 'start.taxValue'];
  if (claimedToDate < 0n || claimedToDate > cost - boostToDate - taxValue) return ['invalid_amount', 'start.claimedToDate'];
  return at < firstEnd ? undefined : ['before_register', 'yearEnd'];
}

const areYearEnds = (ends: readonly string[]) => ends.length > 0 && ends.every((end, index) => isYearEnd(end) && (index === 0 || ends[index - 1]! < end));

const skipsAYear = (since: string, ends: readonly string[]) => ends.some((end, index) => monthOf(end) - monthOf(ends[index - 1] ?? since) >= 24);

function fault({ available, cost, businessUse = {}, start, disposal }: Asset, yearEnds: readonly string[]): Fault | undefined {
  if (!isDate(available)) return ['invalid_date', 'available'];
  if (disposal && !isDate(disposal.date)) return ['invalid_date', 'disposal.date'];
  if (!areYearEnds(yearEnds)) return ['not_a_year_end', 'yearEnd'];
  if (cost <= 0n) return ['invalid_amount', 'cost'];
  if (disposal && disposal.proceeds < 0n) return ['invalid_amount', 'disposal.proceeds'];
  if (Object.values(businessUse).some((use) => hundredths(use) === undefined)) return ['invalid_business_use', 'businessUse'];
  if (disposal && disposal.date < available) return ['disposed_before_available', 'disposal.date'];
  const lost = Object.keys(businessUse).some((end) => !isYearEnd(end) || (end <= yearEnds.at(-1)! && !yearEnds.includes(end)));
  if (lost) return ['invalid_business_use', 'businessUse'];
  const carried = 'at' in start ? registerFault(available, cost, start, yearEnds[0]!) : undefined;
  if (carried) return carried;
  if (skipsAYear('at' in start ? start.at : available, yearEnds)) return ['not_a_year_end', 'yearEnd'];
  return 'claimBoost' in start && start.claimBoost && available < boostFrom ? ['boost_too_early', 'available'] : undefined;
}

type Sold = { cost: bigint; value: bigint; boost: bigint; claimed: bigint; use: bigint; partBusiness: boolean; unclaimedBoost: bigint | 'unknown' };

function sold({ cost, value, boost, claimed, use, partBusiness, unclaimedBoost }: Sold, proceeds: bigint): Sale | Refused<AssetRefusal> {
  const depreciated = cost - boost - value;
  const over = proceeds > value ? proceeds - value : 0n;
  const under = proceeds < value ? value - proceeds : 0n;
  if (!depreciated && over > 0n && boost > 0n && partBusiness) return no('part_business_gain');
  const atMost = (most: bigint) => (over < most ? over : most);
  const part = (amount: bigint) => (depreciated ? share(amount, claimed, depreciated) : 0n);
  return {
    taxValue: value,
    proceeds,
    recovered: !depreciated ? atMost(boost) : proceeds > cost ? atMost(claimed + boost) : part(over),
    gain: proceeds > cost ? proceeds - cost : 0n,
    loss: depreciated ? part(under) : share(under, use, fullRate),
    ...(proceeds > cost && unclaimedBoost && { unclaimedBoost }),
  };
}

export function assetYear(asset: Asset, yearEnds: readonly string[]): AssetYear | Refused<AssetRefusal> {
  const problem = fault(asset, yearEnds);
  if (problem) return no(...problem);
  const rate = hundredths(asset.rate);
  if (rate === undefined) return no('invalid_rate', 'rate');

  const { building, available, cost, method, start, disposal, businessUse = {} } = asset;
  const carried = 'at' in start ? start : undefined;
  const claim = 'claimBoost' in start && start.claimBoost;
  const boost = carried ? carried.boostToDate : claim ? share(cost, boostPercent, 100n) : 0n;
  const before = yearEnds.at(-2) ?? carried?.at;
  if (disposal && before !== undefined && disposal.date <= before) return no('disposed_earlier');

  let value = carried ? carried.taxValue : cost;
  let claimed = carried ? (carried.claimedToDate ?? cost - boost - value) : 0n;
  let partBusiness = false;
  let claimedBoost = 0n;
  let year: AssetYear = { opening: value, boost: 0n, depreciation: 0n, closing: value, boostToDate: carried ? boost : 0n, claimed: { boost: 0n, depreciation: 0n }, claimedToDate: claimed };
  let previous = carried?.at;
  for (const end of yearEnds) {
    const firstYear = !carried && available <= end && (previous === undefined || previous < available);
    const from = previous === undefined ? monthOf(available) : Math.max(monthOf(previous) + 1, monthOf(available));
    previous = end;
    const use = hundredths(businessUse[end] ?? '100')!;
    const sale = disposal && disposal.date <= end ? disposal : undefined;
    if (firstYear && claim && use === 0n) return no('boost_not_in_business');
    if (sale && building && rate > 0n) return no('building_sale');
    const boosted = firstYear ? boost : 0n;
    const base = method === 'straight_line' ? cost - boost : value - boosted;
    const months = BigInt(Math.max(0, monthOf(end) - from + 1));
    const due = sale || use === 0n ? 0n : share(base, rate * months, fullRate * 12n);
    const depreciation = due < value - boosted ? due : value - boosted;
    const closing = value - boosted - depreciation;
    const deducted = { boost: share(boosted, use, fullRate), depreciation: share(depreciation, use, fullRate) };
    claimed += deducted.depreciation;
    claimedBoost += deducted.boost;
    partBusiness ||= use < fullRate;
    year = { opening: value, boost: boosted, depreciation, closing, boostToDate: boost, claimed: deducted, claimedToDate: claimed };
    if (sale) {
      if (building && sale.proceeds < closing) return no('building_loss');
      if (carried && carried.claimedToDate === undefined && partBusiness) return no('claimed_to_date_needed', 'start.claimedToDate');
      const unclaimedBoost = carried ? boost > 0n && (partBusiness || claimed < cost - boost - closing) && 'unknown' : boost - claimedBoost;
      const outcome = sold({ cost, value: closing, boost, claimed, use, partBusiness, unclaimedBoost: unclaimedBoost || 0n }, sale.proceeds);
      return 'refused' in outcome ? outcome : { ...year, closing: 0n, sale: outcome };
    }
    value = closing;
  }
  return year;
}
