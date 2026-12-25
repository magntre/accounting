import { numberedTooLow } from '../libs/database/src/migration-order.ts';

const [onMain, here] = process.argv.slice(2).map((list) => list.split('\n'));
const low = numberedTooLow(onMain, here);
for (const path of low) console.error(`${path} is not numbered above every migration on main`);
process.exitCode = low.length ? 1 : 0;
