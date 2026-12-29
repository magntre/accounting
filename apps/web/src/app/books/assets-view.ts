import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Account, FixedAsset, NewFixedAsset } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { typedAmount } from '../bank/parts-draft.ts';

export type AssetText = {
  name: string;
  account: string;
  accumulated: string;
  building: boolean;
  bought: string;
  available: string;
  cost: string;
  method: NewFixedAsset['method'];
  rate: string;
  brought: boolean;
  claimBoost: boolean;
  at: string;
  taxValue: string;
  boostToDate: string;
};

export const methods: Readonly<Record<NewFixedAsset['method'], string>> = { diminishing_value: 'Diminishing value', straight_line: 'Straight line' };

export const assetAccounts = (accounts: readonly Account[]): readonly Account[] => accounts.filter(({ type, reserved, stopped }) => type === 'asset' && !reserved && !stopped);

export function requestIds(make: () => string) {
  let unsent: { key: string; id: string } | undefined;
  return {
    of(content: unknown): string {
      const key = JSON.stringify(content);
      if (unsent?.key !== key) unsent = { key, id: make() };
      return unsent.id;
    },
    sent(): void {
      unsent = undefined;
    },
  };
}

export function typedAsset(id: string, text: AssetText, decimals: number): NewFixedAsset | string {
  const amount = (typed: string) => {
    const minor = typedAmount(typed, decimals);
    return minor === undefined || minor < 0n ? undefined : String(minor);
  };
  const unreadable = (what: string) => `Write ${what} as a number${decimals ? ` with at most ${decimals} decimals` : ' with no decimals'}.`;
  const cost = amount(text.cost);
  const taxValue = amount(text.taxValue);
  const boostToDate = amount(text.boostToDate.trim() || '0');
  if (cost === undefined) return unreadable('the cost');
  if (text.brought && taxValue === undefined) return unreadable('the tax value');
  if (text.brought && boostToDate === undefined) return unreadable('the Investment Boost claimed');
  const { name, account, accumulated, building, bought, available, method, rate, brought, claimBoost, at } = text;
  return {
    id,
    name: name.trim(),
    account,
    ...(accumulated && { accumulated }),
    building,
    bought,
    available,
    cost,
    method,
    rate: rate.trim().replace(/\s*%$/, ''),
    start: brought ? { at, taxValue: taxValue!, boostToDate: boostToDate! } : { claimBoost },
  };
}

export function assetView(asset: FixedAsset, decimals: number) {
  const { id, name, account, accumulated, building, bought, available, cost, method, rate, start } = asset;
  const day = (date: string) => formatDay(date, 0);
  const figure = (amount: string) => formatFigure(amount, decimals);
  const carried =
    'at' in start
      ? `Brought over at ${day(start.at)} with a tax value of ${figure(start.taxValue.amount)}${start.boostToDate.amount === '0' ? '' : `, after Investment Boost of ${figure(start.boostToDate.amount)}`}`
      : start.claimBoost
        ? 'Investment Boost claimed'
        : '';
  return {
    id,
    name,
    account: `${account.code} ${account.name}${accumulated ? `, depreciation on ${accumulated.code} ${accumulated.name}` : ''}${building ? ', a building' : ''}`,
    bought: day(bought),
    available: day(available),
    cost: `${figure(cost.amount)} ${cost.currency}`,
    method: `${methods[method]} at ${rate}%`,
    carried,
  };
}

export const removeQuestion = (name: string) => `Remove ${name} from the register? Nothing is booked. To have it back you add it again.`;
export const addedWords = (name: string) => `${name} added.`;
export const removedWords = (name: string) => `${name} removed.`;
export const broughtWords = (count: number) => `${count === 1 ? '1 asset' : `${count} assets`} added from the file.`;

const problems = new Map<string, string>([
  ['name', 'Give a name of at most 100 characters.'],
  ['same_account', 'Choose another account for accumulated depreciation than the asset account.'],
  ['invalid_date', 'Check the dates.'],
  ['available_before_bought', 'The day it was in use from cannot be before the day it was bought.'],
  ['invalid_rate', 'Write the rate as a percentage from 0 to 100, with at most two decimals.'],
  ['invalid_amount', 'Check the amounts. The tax value and the Investment Boost claimed cannot together be more than the cost, and the cost is more than zero.'],
  ['no_balance_date', 'The books have no balance date yet, so the financial year is not known.'],
  ['not_a_year_end', 'The day it is brought over at must be the last day of a financial year.'],
  ['available_after_register', 'An asset brought over was in use by the day it is brought over at.'],
  ['boost_too_early', 'Investment Boost starts with assets first in use on 22 May 2025.'],
  ['too_many_assets', 'The register is full: it takes 2,000 assets, removed ones counted.'],
  ['id_used', 'This was sent before with other details. Reload the page and check the list.'],
  ['no_asset', 'That asset is not in the register. Reload the page.'],
]);

export function assetProblem(error: ApiError): string {
  const unfit = error.details.find(({ code }) => code === 'account_unfit');
  if (unfit) return `Account ${unfit.value} cannot hold an asset. Choose an asset account in use that is not a bank account and that the books use for nothing else.`;
  const known = error.details.map(({ code }) => problems.get(code)).find(Boolean);
  if (known) return known;
  if (error.status === 403) return 'You are not allowed to change the register.';
  if (error.status === 0) return 'The app is not answering. Check your connection.';
  return 'It was not saved.';
}
