import { accountRoles } from '../../../../libs/api/src/account-roles.ts';
import { booksNeed, chartPlace, openingGstWords, openingPlace } from '../../../../libs/api/src/refusal-words.ts';

export { booksNeed, openingGstWords };

export const booksNeedSentence = (value: string | undefined) => `T${booksNeed(value).slice(1)}.`;

const pointsTo = (where: string) => (said: string | readonly (string | null | undefined)[] | null | undefined) =>
  [said].flat().some((words) => words?.includes(where));

export const pointsToChart = pointsTo(chartPlace);

export const pointsToTransfers = pointsTo(accountRoles.transfers.account);

const exchange = [accountRoles.fx_clearing.account, accountRoles.fx_result.account].map(pointsTo);

export const pointsToExchange = (said: string | readonly (string | null | undefined)[] | null | undefined) =>
  exchange.some((points) => points(said));

export const openingGstSentence = `T${openingGstWords.slice(1)}.`;

export const pointsToOpening = pointsTo(openingPlace);

export const pointsToUnpaid = pointsTo('Settings, Unpaid invoices and bills');

export const pointsToBusiness = pointsTo('Settings, Your business');

export const pointsToBank = pointsTo('Bank, Bank accounts');

export const pointsToGateways = pointsTo('Settings, Payment gateways');
