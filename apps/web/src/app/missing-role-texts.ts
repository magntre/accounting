import { accountsNeeded } from '../../../../libs/api/src/account-roles.ts';

const place = 'Settings, Chart of accounts';

export function booksNeed(value: string | undefined): string {
  const roles = value?.split(' ') ?? [];
  return `the books need ${accountsNeeded(roles)}. Choose ${roles.length > 1 ? 'them' : 'it'} in ${place}`;
}

export const booksNeedSentence = (value: string | undefined) => `T${booksNeed(value).slice(1)}.`;

export const pointsToChart = (said: string | readonly (string | null | undefined)[] | null | undefined) =>
  [said].flat().some((words) => words?.includes(place));

const openingPlace = 'Settings, Opening balances';

export const openingGstWords = `the GST of the unpaid invoices and bills at the start is not settled. Settle it in ${openingPlace}`;

export const openingGstSentence = `T${openingGstWords.slice(1)}.`;

export const pointsToOpening = (said: string | readonly (string | null | undefined)[] | null | undefined) =>
  [said].flat().some((words) => words?.includes(openingPlace));
