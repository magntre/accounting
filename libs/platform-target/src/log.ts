export type Log = (event: string, fields: Readonly<Record<string, string | number | readonly string[] | undefined>>) => void;
