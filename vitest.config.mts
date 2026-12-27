import { defineConfig } from "vitest/config";

// Vitest owns the TypeScript suites (backend integration, migrations, product
// metrics, recovery). The unit tests under tests/*.test.mjs run through
// `node --test` (npm run test:app) and the browser journeys under tests/e2e
// are Playwright specs (npm run test:e2e), so both are excluded here to keep a
// bare `vitest run` meaningful.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**", ".next/**"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
