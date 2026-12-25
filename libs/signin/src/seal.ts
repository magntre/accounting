import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { SettingsError } from '../../database/src/settings.ts';

export type SealingKey = { id: string; key: Buffer };
export type Keys = [SealingKey, ...SealingKey[]];
export type Owner = { tenant: string; user: string };
export type Sealed = { keyId: string; sealed: Buffer };

const line = /^([a-z0-9-]{1,32}) ([A-Za-z0-9+/]{43}=)$/;

export function readKeys(text: string): Keys {
  const keys = text
    .split('\n')
    .map((each) => each.trim())
    .filter(Boolean)
    .map((each) => {
      const found = line.exec(each);
      if (!found) throw new SettingsError('every line of the key file is a name, a space and 32 bytes in base64');
      return { id: found[1]!, key: Buffer.from(found[2]!, 'base64') };
    });
  if (!keys.length) throw new SettingsError('the key file holds no key');
  if (new Set(keys.map(({ id }) => id)).size !== keys.length) throw new SettingsError('a key name is in the key file twice');
  return keys as Keys;
}

const bound = ({ tenant, user }: Owner, keyId: string) => Buffer.from(JSON.stringify([tenant, user, keyId]));

export function seal([{ id, key }]: Keys, owner: Owner, secret: Buffer): Sealed {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(bound(owner, id));
  const body = Buffer.concat([cipher.update(secret), cipher.final()]);
  return { keyId: id, sealed: Buffer.concat([nonce, cipher.getAuthTag(), body]) };
}

export function open(keys: Keys, owner: Owner, { keyId, sealed }: Sealed): Buffer {
  const found = keys.find(({ id }) => id === keyId);
  if (!found) throw new SettingsError(`the key file has no key named ${keyId}`);
  const decipher = createDecipheriv('aes-256-gcm', found.key, sealed.subarray(0, 12), { authTagLength: 16 })
    .setAAD(bound(owner, keyId))
    .setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}
