import { readSetting, SettingsError, type Env } from '../settings.ts';

export type ProviderSettings = {
  name: string;
  label: string;
  issuer: URL;
  clientId: string;
  clientSecret: string;
  tenants?: string[];
};

export type SessionLimits = { idleMinutes: number; hours: number };

const providerName = /^[a-z][a-z0-9-]{0,31}$/;

export function providerNames(env: Env): string[] {
  const names = env.ACCOUNTING_SIGNIN_PROVIDERS?.split(',').map((name) => name.trim()) ?? [];
  if (!names.every((name) => providerName.test(name)) || new Set(names).size !== names.length) {
    throw new SettingsError('ACCOUNTING_SIGNIN_PROVIDERS must be names in lower case, such as google,microsoft');
  }
  return names;
}

export function providerSettings(env: Env): ProviderSettings[] {
  return providerNames(env).map((name) => {
    const prefix = `ACCOUNTING_SIGNIN_${name.toUpperCase().replaceAll('-', '_')}`;
    const issuer = URL.parse(env[`${prefix}_ISSUER`] ?? '');
    if (issuer?.protocol !== 'https:' || issuer.search || issuer.hash || issuer.username) {
      throw new SettingsError(`${prefix}_ISSUER must be an https address`);
    }
    const clientId = env[`${prefix}_CLIENT_ID`];
    if (!clientId) throw new SettingsError(`${prefix}_CLIENT_ID is not set`);
    const tenants = env[`${prefix}_TENANTS`]?.toLowerCase().split(',').map((tenant) => tenant.trim());
    if (tenants && !tenants.every((tenant) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(tenant))) {
      throw new SettingsError(`${prefix}_TENANTS must be tenant ids, separated by commas`);
    }
    const clientSecret = readSetting(env, `${prefix}_CLIENT_SECRET_FILE`);
    const label = env[`${prefix}_LABEL`] || name;
    if (!/^\P{Cc}{1,40}$/u.test(label)) throw new SettingsError(`${prefix}_LABEL must be 1 to 40 characters`);
    return { name, label, issuer, clientId, clientSecret, tenants };
  });
}
