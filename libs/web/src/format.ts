const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatAmount(minor: string, decimals: number): string {
  const value = BigInt(minor);
  const digits = String(value < 0n ? -value : value).padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals).replace(/\B(?=(\d{3})+$)/g, ',');
  const fraction = decimals > 0 ? `.${digits.slice(-decimals)}` : '';
  const sign = value < 0n ? '−' : value > 0n ? '+' : '';
  return `${sign}${whole}${fraction}`;
}

export function formatDay(date: string, thisYear: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const short = `${day} ${months[(month ?? 1) - 1]}`;
  return year === thisYear ? short : `${short} ${year}`;
}

export function clock(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-NZ', { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(instant));
}

export const numbered = (word: string, number: string) => (number ? `${word} ${number}` : `${word} with no number`);
export const calledBy = (word: string, number: string, date: string, thisYear: number) =>
  number ? `${word} ${number}` : `${word} of ${formatDay(date, thisYear)} with no number`;
export const apart = (names: readonly string[]) =>
  names.map((name, at) => {
    const before = names.slice(0, at).filter((each) => each === name).length;
    return before ? `${name} (${before + 1})` : name;
  });

export function formatFigure(minor: string, decimals: number): string {
  return formatAmount(minor, decimals).replace('+', '');
}
