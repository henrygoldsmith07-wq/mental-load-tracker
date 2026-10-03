/**
 * The server the Playwright suite runs against.
 *
 * Three properties this script exists to guarantee:
 *
 *  1. A fresh production build. `next dev` recompiles routes on first visit
 *     and pushes HMR updates mid-test, which unmounts React trees and makes
 *     Playwright see detached elements. That looked like a broken app but was
 *     the dev server, so the suite now runs against what actually ships, and
 *     it always builds first so a stale `.next` can never make tests pass
 *     against old code. Set NOTICED_E2E_SKIP_BUILD=1 only for fast local
 *     iteration on a build you just made yourself.
 *
 *  2. A fresh database per run. Every run boots on an empty `noticed.db`, so
 *     no test can depend on rows a previous run left behind.
 *
 *  3. A port this suite owns. It is claimed here just before `next start`, so
 *     a squatter fails the run immediately and legibly instead of answering
 *     Playwright's requests with a different application. Each Playwright
 *     context also sends its own `x-forwarded-for`, so the per-IP register
 *     limiter sees distinct clients exactly like real users do; production
 *     limits are untouched and stay covered by tests/backend.integration.test.ts.
 */

import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.NOTICED_E2E_PORT ?? 43211);
const databasePath = path.join(root, "data", "e2e.db");

for (const suffix of ["", "-wal", "-shm"]) {
  rmSync(databasePath + suffix, { force: true });
}

const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");

if (process.env.NOTICED_E2E_SKIP_BUILD !== "1") {
  const build = spawnSync(process.execPath, [nextBin, "build"], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (build.status !== 0) {
    console.error("e2e-server: production build failed; not starting the server");
    process.exit(build.status ?? 1);
  }
}

/**
 * Claim the port for one moment to prove nothing else holds it. Binding and
 * releasing is enough: if this fails, the run stops here with the port named,
 * rather than every test failing against someone else's server.
 */
await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.unref();
  probe.once("error", reject);
  probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
}).catch((error) => {
  console.error(
    `e2e-server: port ${port} is already in use (${error.code}). ` +
      "Another dev server is squatting on it; stop that process or run the suite elsewhere.",
  );
  process.exit(1);
});

const child = spawn(
  process.execPath,
  [nextBin, "start", "--port", String(port), "--hostname", "127.0.0.1"],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      NOTICED_DATABASE_PATH: databasePath,
    },
  },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => process.exit(code ?? 0));
