export const publicRoute = 'public';

export type Permission = typeof publicRoute;

export const permissionKey = 'accounting:permission';

export function allowed(permission: unknown): boolean {
  return permission === publicRoute;
}
