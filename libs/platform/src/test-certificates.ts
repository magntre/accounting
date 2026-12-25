import { createPrivateKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

export type Algorithm = 'ml-dsa-87' | 'ml-dsa-65' | 'ec';
export type Identity = { cert: Buffer; key: Buffer };
export type Authority = Identity & { name: string; signer: KeyObject; algorithm: Algorithm };

const signatures = {
  'ml-dsa-87': { oid: '2.16.840.1.101.3.4.3.19', hash: null },
  'ml-dsa-65': { oid: '2.16.840.1.101.3.4.3.18', hash: null },
  ec: { oid: '1.2.840.10045.4.3.3', hash: 'sha384' },
};

function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const hex = body.length.toString(16);
  const bytes = Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex');
  const length = body.length < 128 ? Buffer.from([body.length]) : Buffer.from([0x80 | bytes.length, ...bytes]);
  return Buffer.concat([Buffer.from([tag]), length, body]);
}

const sequence = (...parts: Buffer[]) => der(0x30, ...parts);
const bits = (content: Buffer) => der(0x03, Buffer.from([0]), content);
const yes = der(0x01, Buffer.from([0xff]));

function oid(dotted: string): Buffer {
  const [first, second, ...rest] = dotted.split('.').map(Number);
  const encoded = [first! * 40 + second!, ...rest].flatMap((value) => {
    const groups = [value & 0x7f];
    for (let left = value >> 7; left > 0; left >>= 7) groups.unshift((left & 0x7f) | 0x80);
    return groups;
  });
  return der(0x06, Buffer.from(encoded));
}

const named = (name: string) => sequence(der(0x31, sequence(oid('2.5.4.3'), der(0x0c, Buffer.from(name)))));
const time = (date: Date) => der(0x17, Buffer.from(date.toISOString().replace(/\D/g, '').slice(2, 14) + 'Z'));
const extension = (id: string, value: Buffer) => sequence(oid(id), der(0x04, value));

const usages = { server: '1.3.6.1.5.5.7.3.1', client: '1.3.6.1.5.5.7.3.2' };

export function certificate(
  name: string,
  algorithm: Algorithm,
  issuer?: Authority,
  ca = !issuer,
  usage: (keyof typeof usages)[] = [],
  { signsOnly = false, constraints }: { signsOnly?: boolean; constraints?: Buffer } = {},
): Authority {
  const options = algorithm === 'ec' ? { namedCurve: 'P-384' } : undefined;
  const { publicKey, privateKey } = generateKeyPairSync(algorithm as 'ec', options as { namedCurve: string });
  const signing = signatures[issuer?.algorithm ?? algorithm];
  const identifier = sequence(oid(signing.oid));
  const purpose = ca
    ? extension('2.5.29.19', sequence(yes))
    : extension('2.5.29.17', sequence(der(0x82, Buffer.from('localhost'))));
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([1]), randomBytes(8)),
    identifier,
    named(issuer?.name ?? name),
    sequence(time(new Date(Date.now() - 3_600_000)), time(new Date(Date.now() + 86_400_000))),
    named(name),
    publicKey.export({ type: 'spki', format: 'der' }),
    der(
      0xa3,
      sequence(
        purpose,
        ...(constraints ? [extension('2.5.29.19', constraints)] : []),
        ...(usage.length ? [extension('2.5.29.37', sequence(...usage.map((u) => oid(usages[u]))))] : []),
        ...(signsOnly ? [extension('2.5.29.15', der(0x03, Buffer.from([7, 0x80])))] : []),
      ),
    ),
  );
  const signature = sign(signing.hash, body, issuer?.signer ?? privateKey);
  const encoded = sequence(body, identifier, bits(signature)).toString('base64');
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  return {
    name,
    algorithm,
    signer: createPrivateKey(key),
    cert: Buffer.from(`-----BEGIN CERTIFICATE-----\n${encoded.replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`),
    key: Buffer.from(key),
  };
}
