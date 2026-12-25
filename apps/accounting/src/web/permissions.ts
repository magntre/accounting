export const publicRoute = 'public';
export const useSession = 'session';

export type Permission = typeof publicRoute | typeof useSession;

export const permissionKey = 'accounting:permission';

const roles: Record<string, readonly Permission[]> = { owner: [useSession] };

export function allowed(role: string, permission: unknown): boolean {
  return roles[role]?.includes(permission as Permission) ?? false;
}
