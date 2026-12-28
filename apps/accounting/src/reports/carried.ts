import type { Held } from './fx-position.ts';
import type { Net, PlacedAccount } from './profit-and-loss.ts';
import { foreignHeld } from './translate.ts';

export function atCarried(chart: PlacedAccount[], currency: string, net: Net, held: readonly Held[]): Net {
  const at = new Map(net);
  for (const { key, account, currency: of, amount } of foreignHeld(chart, currency, net)) {
    const rows = held.filter((row) => row.code === account.code && row.currency === of);
    const signed = (column: 'balance' | 'carried') =>
      rows.reduce((all, row) => all + (row.kind === 'payable' ? -row[column] : row[column]), 0n);
    if (signed('balance') !== amount) continue;
    const home = `${account.ledgerAccount} ${currency}`;
    at.set(home, (at.get(home) ?? 0n) + signed('carried'));
    at.delete(key);
  }
  for (const { role, ledgerAccount } of chart) {
    if (role !== 'fx_clearing' || !ledgerAccount) continue;
    for (const key of at.keys()) if (key.startsWith(`${ledgerAccount} `)) at.delete(key);
  }
  return at;
}
