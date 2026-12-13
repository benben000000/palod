import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  use: {
    baseURL: 'http://127.0.0.1:3100',
    channel: 'chrome',
    headless: true,
    viewport: { width: 375, height: 812 },
    acceptDownloads: true,
  },
  webServer: {
    command: 'node -e "require(\'fs\').rmSync(\'.tingi-local-db-e2e\', {recursive:true,force:true}); require(\'fs\').rmSync(\'.tingi-local-storage-e2e\', {recursive:true,force:true});" && npx.cmd next start -p 3100 -H 127.0.0.1',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      TINGI_SANDBOX_MODE: 'true',
      TINGI_LOCAL_DB_DIR: '.tingi-local-db-e2e',
      TINGI_LOCAL_STORAGE_DIR: '.tingi-local-storage-e2e',
      NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:3100',
      PAYMONGO_WEBHOOK_SECRET: 'whsk_sandbox_local_secret',
      CRON_SECRET: 'e2e_cron_secret_1234567890',
    },
  },
});
