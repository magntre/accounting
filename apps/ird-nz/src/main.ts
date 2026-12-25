import { once } from 'node:events';
import { run } from './commands.ts';
import { startFilingListener } from './listen.ts';
import { listenSettings } from './settings.ts';

process.exitCode = await run(
  process.argv.slice(2),
  process.env,
  { say: (line) => console.log(line), warn: (line) => console.error(line) },
  async (database) => {
    const settings = listenSettings(process.env);
    const stopping = new AbortController();
    const stop = () => stopping.abort();
    process.once('SIGTERM', stop).once('SIGINT', stop);
    const stopped = once(stopping.signal, 'abort');
    const listener = await startFilingListener(settings, database, (event, fields) =>
      console.log(JSON.stringify({ event, ...fields })),
    );
    await stopped;
    await listener.stop();
  },
);
