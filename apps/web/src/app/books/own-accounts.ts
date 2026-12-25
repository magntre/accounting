import type { Account } from './books-api.ts';

export const ownAccounts = (accounts: readonly Account[]) => accounts.filter(({ code }) => code !== 'OPENING');
