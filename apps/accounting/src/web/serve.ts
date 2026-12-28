import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { assistantEndpoints, assistants } from '../assistants/endpoints.ts';
import { mcpEndpoint } from '../assistants/mcp.ts';
import { toolbox } from '../assistants/tools.ts';
import type { Database } from '../database/database.ts';
import { logged, type LedgerCalls } from '../ledger.ts';
import { sender } from '../outbox/sender.ts';
import { allowEnrolment } from '../../../../libs/signin/src/authenticator.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import type { Clock } from '../../../../libs/signin/src/clock.ts';
import { onlyFor } from '../books/submit-opening.ts';
import { hostOptions, listenWeb, type Hosting, type Log, type Web as Hosted } from '../../../../libs/signin/src/web/host.ts';
import { bodyReader } from '../../../../libs/signin/src/web/bodies.ts';
import { gate, RateLimit } from '../../../../libs/signin/src/web/limits.ts';
import { cookies } from '../signin/cookies.ts';
import type { WebSettings } from './settings.ts';
import { offeredTools } from './offered.ts';
import { fileTypes, longestUploadSeconds } from './uploads.ts';
import { controllers, WebModule } from './web.module.ts';

const mediaTypes = ['application/json', 'text/csv', ...fileTypes];
const lookupsAtOnce = 4;
const lookupsWaiting = 200;
const lookupPatience = 5_000;

export type { Log };

export type Web = Hosted<INestApplication>;

export async function startWeb(
  settings: WebSettings,
  database: Database,
  log: Log,
  { now = Date.now, ledger, delivers = true }: { now?: Clock; ledger?: LedgerCalls; delivers?: boolean } = {},
): Promise<Web> {
  const signIn = new SignIn(database, { ...settings, cookies, linked: allowEnrolment, pages: ['/assistants/allow/:request'] }, now);
  const served = settings.assistants ? { ...settings, ...settings.assistants } : null;
  const access = served ? assistants(served, database, now) : null;
  const ledgerLog = (line: string) => log(JSON.stringify({ ledger: line }));
  const module = WebModule.register(
    database,
    signIn,
    new RateLimit(settings.apiPerSession, now),
    { lookups: gate(lookupsAtOnce, lookupsWaiting, lookupPatience), bodies: bodyReader({ json: settings.jsonBytes, raw: { 'text/csv': settings.csvBytes } }), fileQuota: settings.fileQuotaBytes, entriesBytes: 8 * settings.csvBytes },
    ledger && delivers ? onlyFor(settings.tenant, sender(database, ledger, ledgerLog)) : null,
    ledger ? logged(ledger, 'command=serve', ledgerLog) : null,
    settings.rates,
    settings.tenant,
    settings.authenticatorKeys,
    access,
  );
  const app = await NestFactory.create<NestExpressApplication>(module, hostOptions(settings, longestUploadSeconds));
  let open: Hosting['open'];
  if (served) {
    const signingIn = assistantEndpoints(served, access!, now);
    const calling = mcpEndpoint(served, access!, database, toolbox(offeredTools(controllers), (type) => app.get(type), now), now);
    open = (request, response, next) => signingIn(request, response, () => calling(request, response, next));
  }
  return listenWeb(app, settings, {
    name: 'ACCOUNTING',
    log,
    now,
    mediaTypes,
    open,
    bounded: true,
    framesFiles: true,
  });
}
