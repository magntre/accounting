export const postingsByKey = (alias: string, tenant: string, key: string) =>
  `(SELECT ${key} AS key OFFSET 0) by_key JOIN postings ${alias} ON ${alias}.tenant_id = ${tenant} AND ${alias}.external_id = by_key.key`;
