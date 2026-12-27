import { expect, test } from './fixtures.ts';
import { standInReports } from './reports.ts';

const scale = 3;
const inside = { face: 8 * scale, edge: 4 * scale, side: 7 * scale };

test.use({ baseURL: 'https://accounting:8443', deviceScaleFactor: scale });

test('text stands in the middle of buttons and fields', async ({ page }) => {
  const offCentre = async (control: ReturnType<typeof page.locator>) => {
    const picture = (await control.screenshot()).toString('base64');
    const box = (await control.boundingBox())!;
    const letter = await page.evaluate(async ({ data, inside }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const { width, height } = image;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const draw = canvas.getContext('2d')!;
      draw.drawImage(image, 0, 0);
      const pixels = draw.getImageData(0, 0, width, height).data;
      const at = (x: number, y: number) => pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 3);
      const face = at(inside.face, Math.floor(height / 2));
      const ink = (x: number, y: number) => at(x, y).reduce((sum, value, i) => sum + Math.abs(value - face[i]!), 0) > 150;
      const rows = [...Array(height - 2 * inside.edge).keys()].map((y) => y + inside.edge);
      const columns: number[] = [];
      for (let x = inside.side; x < width - inside.side; x++) {
        if (rows.some((y) => ink(x, y))) columns.push(x);
        else if (columns.length) break;
      }
      const inked = rows.filter((y) => columns.some((x) => ink(x, y)));
      return { top: inked[0]!, bottom: inked.at(-1)! + 1 };
    }, { data: picture, inside });
    return Math.floor(box.y) + (letter.top + letter.bottom) / 2 / scale - (box.y + box.height / 2);
  };
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: { setUp: true, enrolled: true, enrolWithoutCode: false, unlockedUntil: null, waitUntil: null, refusedCodes: { count: 2, last: '2026-07-01T02:30:00Z' } } }));
  await page.goto('/account');
  await page.getByLabel('Code from the app').fill('H1234');
  await expect.poll(() => page.evaluate(() => ['400', '600'].every((weight) => document.fonts.check(`${weight} 1em "Source Sans 3"`)))).toBe(true);
  for (const control of [page.getByRole('button', { name: 'Unlock' }), page.getByRole('button', { name: 'Dismiss' }), page.getByLabel('Code from the app'), page.getByRole('navigation').getByRole('link', { name: 'Bank' })]) {
    await expect(control).toBeVisible();
    expect(Math.abs(await offCentre(control))).toBeLessThanOrEqual(0.5);
  }
  await standInReports(page);
  await page.goto('/reports/profit?from=2025-04-01&to=2026-03-31');
  const show = page.getByRole('button', { name: 'Show' });
  await expect(show).toBeVisible();
  expect(Math.abs(await offCentre(show))).toBeLessThanOrEqual(0.5);
  const middle = async (control: ReturnType<typeof page.locator>) => {
    const box = (await control.boundingBox())!;
    return box.y + box.height / 2;
  };
  for (const name of ['Compare with a year earlier', 'A column for each month']) {
    expect(Math.abs((await middle(page.getByRole('checkbox', { name }))) - (await middle(show)))).toBeLessThanOrEqual(0.5);
  }
});
