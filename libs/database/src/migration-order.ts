const migration = /^(apps\/[^/]+\/migrations)\/(\d+)_[^/]*\.sql$/;

export function numberedTooLow(onMain: string[], here: string[]): string[] {
  const last = new Map<string, number>();
  for (const path of onMain) {
    const [, folder, number] = migration.exec(path) ?? [];
    if (folder) last.set(folder, Math.max(last.get(folder) ?? 0, Number(number)));
  }
  const known = new Set(onMain);
  return here.filter((path) => {
    const [, folder, number] = migration.exec(path) ?? [];
    return folder !== undefined && !known.has(path) && Number(number) <= (last.get(folder) ?? 0);
  });
}
