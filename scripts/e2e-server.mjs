/**
 * The server the Playwright suite runs against.
 *
 * Three properties this script exists to guarantee:
 *
 *  1. The same artefact production runs. `next dev` recompiles routes on first
 *     visit and pushes HMR updates mid-test, which unmounts React trees and
 *     makes Playwright see detached elements. `next start` is also not what
 *     ships: with `output: "standalone"` Next itself warns that `next start`
 *     is the wrong entrypoint (see the warning this script's output carried
 *     for months), and Docker runs `node .next/standalone/server.js`. So the
 *     suite boots that same standalone server — if the shipped entrypoint
 *     breaks, tests break with it. It always builds first so a stale `.next`
 *     can never make tests pass against old code. Set
 *     NOTICED_E2E_SKIP_BUILD=1 only for fast local iteration on a build you
 *     just made yourself.
 *
 *  2. A fresh database per run. Every run boots on an empty `noticed.db`, so
 *     no test can depend on rows a previous run left behind.
 *
 *  3. A port this suite owns. It is claimed here just before the server
 *     starts, so a squatter fails the run immediately and legibly instead of
 *     answering Playwright's requests with a different application. Each
 *     Playwright context also sends its own `x-forwarded-for`, so the per-IP
 *     register limiter sees distinct clients exactly like real users do;
 *     production limits are untouched and stay covered by
 *     tests/backend.integration.test.ts.
 */

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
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

// The standalone bundle is what Docker copies and runs, but it is only the
// runtime: the Dockerfile adds the static assets, public files and backend
// alongside it. Mirror that layout exactly here — missing .next/static leaves
// the HTML served and every JS chunk 404'd, so React never hydrates and every
// test times out waiting on a dead page.
const standaloneRoot = path.join(root, ".next", "standalone");
const standaloneServer = path.join(standaloneRoot, "server.js");
if (!existsSync(standaloneServer)) {
  console.error("e2e-server: no .next/standalone/server.js — the build did not produce a standalone bundle");
  process.exit(1);
}

function mirrorDir(fromDir, toDir) {
  if (!existsSync(fromDir)) return;
  mkdirSync(toDir, { recursive: true });
  for (const entry of readdirSync(fromDir, { withFileTypes: true })) {
    const from = path.join(fromDir, entry.name);
    const to = path.join(toDir, entry.name);
    if (entry.isDirectory()) mirrorDir(from, to);
    else copyFileSync(from, to);
  }
}

mirrorDir(path.join(root, ".next", "static"), path.join(standaloneRoot, ".next", "static"));
mirrorDir(path.join(root, "public"), path.join(standaloneRoot, "public"));
mirrorDir(path.join(root, "backend"), path.join(standaloneRoot, "backend"));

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

const child = spawn(process.execPath, [standaloneServer], {
  cwd: standaloneRoot,
  stdio: "inherit",
  env: {
    ...process.env,
    // Standalone reads HOSTNAME/PORT the way the Docker runtime sets them.
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    NOTICED_DATABASE_PATH: databasePath,
  },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => process.exit(code ?? 0));
