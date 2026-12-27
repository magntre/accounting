import { finished, Readable } from 'node:stream';
import { StreamableFile } from '@nestjs/common';
import { noteFailure, sendError, type Response } from '../../../../libs/signin/src/web/response.ts';

export * from '../../../../libs/signin/src/web/response.ts';

export function download(response: Response, filename: string, body: string): string {
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return body;
}

const longestSend = 600_000;

class SendTooSlow extends Error {}

export function streamed(response: Response, filename: string, parts: AsyncGenerator<string>, done: () => void, lasts = longestSend): StreamableFile {
  const body = Readable.from(parts, { objectMode: false });
  const deadline = setTimeout(() => {
    noteFailure(response, 'unavailable', new SendTooSlow());
    response.destroy();
  }, lasts);
  finished(response, () => {
    clearTimeout(deadline);
    body.destroy();
    done();
  });
  const sent = new StreamableFile(body, { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${filename}"` });
  return sent.setErrorHandler((error) => {
    if (!response.headersSent) response.removeHeader('Content-Disposition');
    sendError(response, error);
  });
}
