export const accountRoles = {
  receivable: { account: 'an account for money customers owe', types: ['asset'] },
  payable: { account: 'an account for money owed to suppliers', types: ['liability'] },
  tax: { account: 'an account for GST', types: ['liability', 'asset'] },
  tax_pending: { account: 'an account for GST on unpaid invoices and bills', types: ['liability', 'asset'] },
  tax_rounding: { account: 'an account for GST rounding', types: ['expense', 'income'] },
  sales: { account: 'an account for sales from the billing system', types: ['income'] },
  fx_clearing: { account: 'an account for money moving between currencies', types: ['asset', 'liability'] },
  fx_result: { account: 'an account for exchange gains and losses', types: ['expense', 'income'] },
  transfers: { account: 'an account for money moving between your own accounts', types: ['asset', 'liability'] },
  money_held: { account: 'an account for money held for customers', types: ['liability'] },
} as const;

export type AccountRole = keyof typeof accountRoles;

export const isAccountRole = (role: string): role is AccountRole => Object.hasOwn(accountRoles, role);

export function accountsNeeded(roles: readonly string[]): string {
  const named = [...new Set(roles)].filter(isAccountRole).map((role) => accountRoles[role].account);
  return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : (named[0] ?? 'an account');
}
