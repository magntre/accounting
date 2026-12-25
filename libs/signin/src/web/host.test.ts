import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, mock } from 'node:test';
import { listenWeb, type Host } from './host.ts';
import type { ServerSettings } from './settings.ts';

const minute = 60_000;
const nothing = () => undefined;

test('a listening server takes up a renewed certificate until it is closed', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'web-host-'));
  t.after(() => rmdirSync(root));
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let onDisk = { cert: Buffer.from('first'), key: Buffer.from('key'), expires: 'Jan  1 00:00:00 2100 GMT' };
  const applied: string[] = [];
  const app: Host = {
    disable: nothing,
    use: nothing,
    useStaticAssets: nothing,
    listen: async () => undefined,
    getHttpServer: () => ({
      address: () => ({ port: 1 }),
      prependListener: nothing,
      setSecureContext: ({ cert }: { cert: Buffer }) => applied.push(cert.toString()),
      closeAllConnections: nothing,
    }),
    close: async () => undefined,
  };
  const settings = {
    ...onDisk,
    reread: () => onDisk,
    origin: new URL('https://localhost'),
    root,
    index: '',
    requestSeconds: 1,
  } as unknown as ServerSettings;
  const lines: string[] = [];
  const web = await listenWeb(app, settings, { name: 'OTHER', log: (line) => lines.push(line), now: () => 0, mediaTypes: [] });
  onDisk = { ...onDisk, cert: Buffer.from('second') };
  mock.timers.tick(minute);
  await web.close();
  onDisk = { ...onDisk, cert: Buffer.from('third') };
  mock.timers.tick(minute);
  mock.timers.reset();
  assert.deepEqual(applied, ['second']);
  assert.match(lines.join(), /"certificate":"reloaded"/);
});
