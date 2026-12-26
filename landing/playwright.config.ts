import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: 'landing.spec.ts',
  use: {
    baseURL: 'http://127.0.0.1:4184',
    launchOptions: { executablePath: process.env.FITNESS_CHROMIUM_PATH || undefined },
  },
  webServer: {
    command: 'npm run preview:landing -- --host 127.0.0.1 --port 4184 --strictPort',
    url: 'http://127.0.0.1:4184',
  },
});
