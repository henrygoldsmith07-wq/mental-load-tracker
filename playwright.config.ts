import { defineConfig, devices } from "@playwright/test";

/**
 * A deliberately uncommon port, owned exclusively by this suite.
 *
 * 3100 and 3210 are what other local dev servers on a shared machine use —
 * and Playwright's `reuseExistingServer` once adopted a completely different
 * app that happened to squat on the port. Every test then failed against that
 * foreign app in ways that looked like product regressions (navigation
 * yielding "Rapport", "Practise", "Progress"). So: fixed, high, never reused.
 */
export const E2E_PORT = 43211;

const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${E2E_PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  // Modest on purpose: every test talks to one server and one SQLite file on
  // a slow disk, and parallel starvation there reads as product flakiness.
  workers: 2,
  reporter: process.env.CI ? "github" : "list",
  // This filesystem is slow enough that a cold production build and first
  // navigation can exceed Playwright's 30s default. That is the machine, not
  // the product, so the budget is generous on purpose.
  timeout: 120_000,
  // Wait budget, not urgency. A sign-up is bcrypt at cost 12 plus a SQLite
  // write, and under two parallel workers on a slow disk the request itself
  // can exceed Playwright's 15s default — the app is working, the wait is too
  // short. Every assertion still waits on real product state, so a generous
  // budget costs a slow run only when something is actually wrong.
  expect: { timeout: 30_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "node scripts/e2e-server.mjs",
        url: baseURL,
        env: { ...process.env, NOTICED_E2E_PORT: String(E2E_PORT) },
        // Never adopt an unrelated process that happens to hold the port.
        reuseExistingServer: false,
        // Generous on purpose. The script does a full production build before
        // it starts the server, and on a slow or network-backed filesystem that
        // routinely takes several minutes. A tight timeout here produces a
        // failure that looks like a broken app but is really a cold build.
        timeout: 600_000,
      },
});
