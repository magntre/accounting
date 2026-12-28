import type { AccountRole } from '../../../../libs/api/src/account-roles.ts';
import type { StarterKind } from '../../../../libs/api/src/routes.ts';
import type { AccountType } from './report.ts';

export type StarterAccount = { code: string; name: string; type: AccountType; role: AccountRole | null; reportLine: string | null };
export type StarterCharts = Record<StarterKind, StarterAccount[]>;
export type { StarterKind };
