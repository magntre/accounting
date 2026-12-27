import { defineConfig, devices } from '@playwright/test';
import { publicKeyHash } from './src/public-key-hash.ts';

const laptop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  outputDir: '/results/output',
  forbidOnly: true,
  fullyParallel: true,
  retries: 0,
  workers: 4,
  timeout: 15_000,
  globalTimeout: 90_000,
  reporter: 'list',
  use: {
    baseURL: 'https://pages:8443',
    locale: 'en-NZ',
    timezoneId: 'Pacific/Auckland',
    contextOptions: { reducedMotion: 'reduce' },
    trace: process.env.CI ? 'off' : 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: [
        `--ignore-certificate-errors-spki-list=${publicKeyHash('/certificates/pages.pem')}`,
        '--font-render-hinting=none',
      ],
    },
  },
  projects: [
    { name: 'laptop-light', testIgnore: 'payroll.spec.ts', use: { ...laptop, colorScheme: 'light' } },
    { name: 'phone-light', testMatch: 'app.spec.ts', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, colorScheme: 'light' } },
    { name: 'payroll', testMatch: 'payroll.spec.ts', use: { ...laptop, colorScheme: 'light' } },
  ],
});
