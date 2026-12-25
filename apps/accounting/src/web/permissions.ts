export const publicRoute = 'public';
export const useSession = 'session';
export const readAccounts = 'accounts.read';
export const importChart = 'accounts.import';
export const readOpening = 'opening.read';
export const bookOpening = 'opening.book';
export const readPostings = 'postings.read';
export const readBank = 'bank.read';
export const readRates = 'rates.read';
export const loadRates = 'rates.import';

const owner = [
  useSession,
  readAccounts,
  importChart,
  readOpening,
  bookOpening,
  readPostings,
  readBank,
  readRates,
  loadRates,
] as const;

export type Permission = typeof publicRoute | (typeof owner)[number];

export const permissionKey = 'accounting:permission';

const roles: Record<string, readonly Permission[]> = { owner };

export function allowed(role: string, permission: unknown): boolean {
  return roles[role]?.includes(permission as Permission) ?? false;
}
