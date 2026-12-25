import { once } from 'node:events';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { Env } from '../../../../libs/database/src/settings.ts';
import type { Clock } from '../../../../libs/signin/src/clock.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import type { Fetch } from '../../../../libs/signin/src/provider.ts';
import { bodyReader } from '../../../../libs/signin/src/web/bodies.ts';
import { hostOptions, listenWeb, type Log, type Web } from '../../../../libs/signin/src/web/host.ts';
import { gate, RateLimit, shared } from '../../../../libs/signin/src/web/limits.ts';
import { renderedSettings, type RenderedSettings } from '../../../../libs/signin/src/web/settings.ts';
import type { Output } from '../command.ts';
import { api } from './api.ts';
import { dispatch } from './routes.ts';

const prefix = 'PAYROLL_NZ';
const cookies = { signIn: '__Host-payroll-nz-signin', session: '__Host-payroll-nz-session' };
const lookupsAtOnce = 4;
const lookupsWaiting = 200;
const lookupPatience = 5_000;

export async function startWeb(
  settings: RenderedSettings,
  database: Database,
  log: Log,
  { now = Date.now, fetch }: { now?: Clock; fetch?: Fetch } = {},
): Promise<Web<NestExpressApplication>> {
  const signIn = new SignIn(database, { ...settings, cookies }, now, fetch);
  const routes = dispatch(
    {
      signIn,
      limit: new RateLimit(settings.apiPerSession, now),
      lookups: gate(lookupsAtOnce, lookupsWaiting, lookupPatience),
      bodies: bodyReader({ json: settings.jsonBytes }),
    },
    api({ signIn, database, probe: shared(() => database.read((client) => client.query('SELECT 1')), 20_000) }),
  );
  class PayrollModule {}
  const app = await NestFactory.create<NestExpressApplication>({ module: PayrollModule }, hostOptions(settings));
  return listenWeb(app, settings, { name: prefix, log, now, mediaTypes: ['application/json'], routes });
}

export async function serveWeb(database: Database, env: Env, { say, warn }: Output): Promise<void> {
  const settings = renderedSettings(env, prefix, Date.now());
  settings.warnings.forEach(warn);
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  process.once('SIGTERM', stop).once('SIGINT', stop);
  const stopped = once(stopping.signal, 'abort');
  const web = await startWeb(settings, database, say);
  say(`payroll-nz serves at ${settings.origin.origin}`);
  await stopped;
  await web.close();
}
