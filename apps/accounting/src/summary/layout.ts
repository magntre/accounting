import type { SummaryLayout, SummaryWidget } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';

const mostWidgets = 50;
const widgetId = /^[a-z][a-z0-9-]{0,39}$/;

function readWidget(value: unknown): SummaryWidget | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { id, column, hidden, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length || typeof id !== 'string' || !widgetId.test(id)) return undefined;
  if ((column !== 1 && column !== 2) || typeof hidden !== 'boolean') return undefined;
  return { id, column, hidden };
}

export function readWidgets(body: unknown): SummaryWidget[] | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { widgets, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length || !Array.isArray(widgets) || widgets.length > mostWidgets) return undefined;
  const read = widgets.map(readWidget);
  if (!read.every((widget) => widget !== undefined)) return undefined;
  return new Set(read.map(({ id }) => id)).size === read.length ? read : undefined;
}

export const layoutOf = (widgets: SummaryWidget[] | undefined): SummaryLayout => (widgets?.length ? { widgets } : { widgets: null });

export function savedLayout(database: Database, tenant: string, user: string): Promise<SummaryLayout> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ widgets: SummaryWidget[] }>(
      'SELECT widgets FROM summary_layouts WHERE tenant_id = $1 AND user_id = $2',
      [tenant, user],
    );
    return layoutOf(rows[0]?.widgets);
  });
}

export function saveLayout(database: Database, tenant: string, user: string, widgets: SummaryWidget[]): Promise<SummaryLayout> {
  return database.withTenant(tenant, async (client) => {
    await client.query(
      `INSERT INTO summary_layouts (tenant_id, user_id, widgets) VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET widgets = excluded.widgets`,
      [tenant, user, JSON.stringify(widgets)],
    );
    return layoutOf(widgets);
  });
}
