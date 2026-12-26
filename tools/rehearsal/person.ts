import { createHmac } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium, type Page } from 'playwright';

export const app = 'https://accounting.test:8443';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const stepNow = () => Math.floor(Date.now() / 30_000);

export async function person() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: app });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  let secret = Buffer.alloc(0);
  let used = 0;

  const code = async () => {
    const step = Math.max(stepNow(), used + 1);
    while (step > stepNow() + 1) await pause(1000);
    used = step;
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const mac = createHmac('sha1', secret).update(counter).digest();
    return String((mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
  };

  const signIn = async (oneTime: string) => {
    await page.getByLabel('One-time code (first time only)').fill(oneTime);
    await page.getByRole('button', { name: 'Sign in with Test provider' }).click();
  };

  const enrol = async () => {
    await page.goto('/account');
    await page.getByRole('button', { name: 'Set up', exact: true }).click();
    const key = (await page.locator('.key').textContent())!.replaceAll(/\s/g, '');
    const bits = [...key].map((letter) => alphabet.indexOf(letter).toString(2).padStart(5, '0')).join('');
    secret = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
    await page.getByLabel('Code from the app').fill(await code());
    await page.getByRole('button', { name: 'Confirm' }).click();
    await page.getByText('Journals are').first().waitFor();
  };

  const allow = async (address: URL, back: string, labels: string[]): Promise<URL> => {
    await page.goto(address.href);
    await page.getByRole('heading', { name: 'Allow an assistant?' }).waitFor();
    for (const label of labels) await page.getByLabel(label).check();
    await page.getByLabel('Code from your authenticator app').fill(await code());
    const answered = page.waitForRequest((request) => request.url().startsWith(back));
    await page.getByRole('button', { name: 'Allow' }).click();
    return new URL((await answered).url());
  };

  return { page: page as Page, signIn, enrol, allow, close: () => browser.close() };
}
