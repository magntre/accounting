import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Database } from '../../../database/src/database.ts';
import type { Env } from '../../../database/src/settings.ts';
import type { Clock } from '../../../signin/src/clock.ts';
import { SignIn } from '../../../signin/src/flow.ts';
import { bodyReader } from '../../../signin/src/web/bodies.ts';
import { hostOptions, listenWeb, type Log, type Web } from '../../../signin/src/web/host.ts';
import { gate, RateLimit, shared } from '../../../signin/src/web/limits.ts';
import { renderedSettings, type RenderedSettings } from '../../../signin/src/web/settings.ts';
import type { List } from '../pages/views.ts';
import { routes } from './routes.ts';

export type Listed = Pick<List, 'title' | 'column' | 'missing'> & {
  list: (database: Database, tenant: string, most: number) => Promise<Pick<List, 'rows' | 'more'>>;
};

export type PagesApp = { name: string; prefix: string; pages: Listed };

const form = 'application/x-www-form-urlencoded';
const formBytes = 4096;
const mostListed = 500;
const lookupsAtOnce = 4;
const lookupsWaiting = 200;
const lookupPatience = 5_000;

const style = () =>
  ['tokens', 'base']
    .map((name) => readFileSync(new URL(`../../../web/src/styles/${name}.css`, import.meta.url), 'utf8'))
    .join('');

export async function startPages(
  { name, prefix, pages }: PagesApp,
  database: Database,
  settings: RenderedSettings,
  log: Log,
  now: Clock = Date.now,
): Promise<Web<NestExpressApplication>> {
  const cookies = { signIn: `__Host-${name}-signin`, session: `__Host-${name}-session` };
  const { title, column, missing, list } = pages;
  const served = routes({
    app: name,
    style: style(),
    signIn: new SignIn(database, { ...settings, cookies }, now),
    limit: new RateLimit(settings.apiPerSession, now),
    lookups: gate(lookupsAtOnce, lookupsWaiting, lookupPatience),
    form: bodyReader({ json: 0, raw: { [form]: formBytes } }),
    list: async (tenant) => ({ title, column, missing, ...(await list(database, tenant, mostListed)) }),
    probe: shared(() => database.read((client) => client.query('SELECT 1')), 20_000),
  });
  class PagesModule {}
  const app = await NestFactory.create<NestExpressApplication>({ module: PagesModule }, hostOptions(settings));
  return listenWeb(app, settings, { name: prefix, log, now, mediaTypes: [form], routes: served });
}

export async function servePages(
  app: PagesApp,
  database: Database,
  env: Env,
  { say, warn }: { say: Log; warn: Log },
): Promise<void> {
  const settings = renderedSettings(env, app.prefix, Date.now());
  settings.warnings.forEach(warn);
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  process.once('SIGTERM', stop).once('SIGINT', stop);
  const stopped = once(stopping.signal, 'abort');
  const web = await startPages(app, database, settings, say);
  say(`${app.name} serves its pages at ${settings.origin.origin}`);
  await stopped;
  await web.close();
}
