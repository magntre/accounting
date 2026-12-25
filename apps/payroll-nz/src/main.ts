import { run } from './commands.ts';

process.exitCode = await run(process.argv.slice(2), process.env, {
  say: (line) => console.log(line),
  warn: (line) => console.error(line),
});
