import { defineConfig } from "@playwright/test";

/** End-to-end tests run against a dev server on :3100 with the demo seed loaded (npm run db:reset). */
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    viewport: { width: 1440, height: 1000 },
    trace: "off",
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  webServer: process.env.E2E_BASE_URL ? undefined : { command: "npx next dev -p 3100", url: "http://localhost:3100/login", reuseExistingServer: true, timeout: 120_000 },
});
