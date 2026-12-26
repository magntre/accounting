import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

export default defineConfig({
  ...base,
  testDir: './pictures',
  testMatch: '**/*.pictures.ts',
  globalTimeout: 120_000,
  use: { ...base.use, launchOptions: { ...base.use!.launchOptions, args: [...base.use!.launchOptions!.args!, '--lang=en-NZ'], env: { LANG: 'en_NZ.UTF-8', LANGUAGE: 'en_NZ' } } },
  projects: base.projects!.filter((project) => project.name === 'laptop-light'),
});
