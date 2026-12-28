type Budget = { type: string; maximumError?: string };
type Workspace = { projects: Record<string, { architect: { build: { options: { budgets?: Budget[] } } } }> };

export function firstLoadFiles(index: string): string[] {
  return (index.match(/<(?:script|link)\b[^>]*>/g) ?? [])
    .filter((tag) => tag.startsWith('<script') || /\srel="(?:stylesheet|modulepreload)"/.test(tag))
    .flatMap((tag) => /\s(?:src|href)="\/([^"]+)"/.exec(tag)?.[1] ?? []);
}

export function firstLoadLimit(angular: string): number | undefined {
  const budgets = Object.values((JSON.parse(angular) as Workspace).projects).flatMap((project) => project.architect.build.options.budgets ?? []);
  const kilobytes = /^(\d+(?:\.\d+)?)kB$/.exec(budgets.find((budget) => budget.type === 'initial')?.maximumError ?? '')?.[1];
  return kilobytes === undefined ? undefined : Number(kilobytes) * 1000;
}

export function sizeLine(bytes: number, limit: number): string {
  const kilobytes = (value: number) => `${(value / 1000).toFixed(2)} kB`;
  return `First load ${kilobytes(bytes)} of ${kilobytes(limit)}, ${kilobytes(limit - bytes)} left`;
}
