import type { AccountRole } from '../../../../libs/api/src/account-roles.ts';
import type { AccountType } from './report.ts';

export type StarterAccount = { code: string; name: string; type: AccountType; role: AccountRole | null; reportLine: string | null };
export type StarterCharts = { sole: StarterAccount[]; company: StarterAccount[] };
export type StarterKind = keyof StarterCharts;
