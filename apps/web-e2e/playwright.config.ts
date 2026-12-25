import { defineConfig, devices } from '@playwright/test';
import { publicKeyHash } from './src/public-key-hash.ts';

const laptop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };

const screens = 'screens.spec.ts';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  outputDir: '/results/output',
  forbidOnly: true,
  fullyParallel: true,
  retries: 0,
  timeout: 15_000,
  globalTimeout: 60_000,
  reporter: 'list',
  use: {
    baseURL: 'https://pages:8443',
    locale: 'en-NZ',
    timezoneId: 'Pacific/Auckland',
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: [
        `--ignore-certificate-errors-spki-list=${publicKeyHash('/certificates/pages.pem')}`,
        '--font-render-hinting=none',
      ],
    },
  },
  projects: [
    { name: 'laptop-light', use: { ...laptop, colorScheme: 'light' } },
    { name: 'laptop-dark', testMatch: screens, use: { ...laptop, colorScheme: 'dark' } },
    { name: 'narrow-light', testMatch: screens, use: { ...laptop, viewport: { width: 800, height: 800 }, colorScheme: 'light' } },
    { name: 'phone-light', testMatch: [screens, 'app.spec.ts'], use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, colorScheme: 'light' } },
  ],
});
