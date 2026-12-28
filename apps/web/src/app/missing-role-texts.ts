import { accountRoles, accountsNeeded } from '../../../../libs/api/src/account-roles.ts';

const place = 'Settings, Chart of accounts';

export function booksNeed(value: string | undefined): string {
  const roles = value?.split(' ') ?? [];
  return `the books need ${accountsNeeded(roles)}. Choose ${roles.length > 1 ? 'them' : 'it'} in ${place}`;
}

export const booksNeedSentence = (value: string | undefined) => `T${booksNeed(value).slice(1)}.`;

const pointsTo = (where: string) => (said: string | readonly (string | null | undefined)[] | null | undefined) =>
  [said].flat().some((words) => words?.includes(where));

export const pointsToChart = pointsTo(place);

export const pointsToTransfers = pointsTo(accountRoles.transfers.account);

const exchange = [accountRoles.fx_clearing.account, accountRoles.fx_result.account].map(pointsTo);

export const pointsToExchange = (said: string | readonly (string | null | undefined)[] | null | undefined) =>
  exchange.some((points) => points(said));

const openingPlace = 'Settings, Opening balances';

export const openingGstWords = `the GST of the unpaid invoices and bills at the start is not settled. Settle it in ${openingPlace}`;

export const openingGstSentence = `T${openingGstWords.slice(1)}.`;

export const pointsToOpening = pointsTo(openingPlace);

export const pointsToUnpaid = pointsTo('Settings, Unpaid invoices and bills');

export const pointsToBank = pointsTo('Bank, Bank accounts');

export const pointsToGateways = pointsTo('Settings, Payment gateways');
