import type { Response } from '../../../../libs/signin/src/web/response.ts';

export * from '../../../../libs/signin/src/web/response.ts';

export function download(response: Response, filename: string, body: string): string {
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return body;
}
