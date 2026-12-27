import { accountsNeeded, type AccountRole } from '../../../../libs/api/src/account-roles.ts';

export const missingRoles = (held: (role: AccountRole) => unknown, ...needed: AccountRole[]) => needed.filter((role) => !held(role));

export const noRole = (...roles: AccountRole[]) => ({
  code: 'no_role' as const,
  value: roles.join(' '),
  message: `the books need ${accountsNeeded(roles)}: run accounts role for ${roles.join(', ')}`,
});
