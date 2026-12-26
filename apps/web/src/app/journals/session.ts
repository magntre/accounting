import { computed, inject } from '@angular/core';
import type { ShownPermission } from '../../../../../libs/api/src/routes.ts';
import { today } from '../reports/report-texts.ts';
import { SESSION } from '../services.ts';

export function journalSession() {
  const service = inject(SESSION);
  const session = computed(() => {
    const now = service.state();
    return now.kind === 'signed-in' ? now.session : null;
  });
  const timeZone = () => session()?.timeZone ?? 'UTC';
  return {
    timeZone,
    today: () => today(timeZone()),
    decimals: () => session()?.decimals ?? 0,
    currency: () => session()?.currency ?? '',
    may: (permission: ShownPermission) => session()?.permissions?.includes(permission) ?? false,
  };
}
