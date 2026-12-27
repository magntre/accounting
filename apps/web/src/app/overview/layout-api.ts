import { routes, type SummaryLayout, type SummaryWidget } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

const isWidget = (value: SummaryWidget) => typeof value?.id === 'string' && (value.column === 1 || value.column === 2) && typeof value.hidden === 'boolean';

function widgetsOf(body: unknown): SummaryWidget[] | null {
  const { widgets } = (body ?? {}) as Partial<SummaryLayout>;
  if (widgets !== null && !(Array.isArray(widgets) && widgets.every(isWidget))) throw badAnswer();
  return widgets;
}

export const summaryLayout = async (api: Api) => widgetsOf(await api.get(`/${routes.summaryLayout}`));

export const saveSummaryLayout = async (api: Api, widgets: SummaryWidget[]) => widgetsOf(await api.post(`/${routes.summaryLayout}`, { widgets }));
