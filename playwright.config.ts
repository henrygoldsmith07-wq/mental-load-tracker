import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run dev -- --port 3100",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        // Generous on purpose. Next's dev server has to compile the whole app
        // before it will answer, and on a slow or network-backed filesystem
        // that routinely takes several minutes. A tight timeout here produces
        // a failure that looks like a broken app but is really a cold start.
        timeout: 420_000,
      },
});
