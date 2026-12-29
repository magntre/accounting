export const roles = ['owner', 'clerk'] as const;
export type Role = (typeof roles)[number];

const clerk = ['employees.read', 'hours.read', 'hours.enter', 'leave.read', 'leave.enter'] as const;
const owner = [...clerk, 'hours.approve', 'leave.approve', 'leave.sensitive', 'people.manage', 'pay.read', 'pay.run', 'pay.approve'] as const;

export type Permission = (typeof owner)[number];

const granted: Record<Role, readonly Permission[]> = { owner, clerk };

export function isRole(role: string): role is Role {
  return Object.hasOwn(granted, role);
}

export function allowed(role: string, permission: Permission): boolean {
  return isRole(role) && granted[role].includes(permission);
}

export function permissionsOf(role: string): readonly Permission[] {
  return isRole(role) ? granted[role] : [];
}
