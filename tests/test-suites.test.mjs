/**
 * Every vitest suite must run in `npm test` and in the verify workflow.
 *
 * `test:security` used to list three files by name, so two suites added later
 * (tests/product-metrics.test.ts, tests/recovery.test.ts) were never run by
 * `npm test` or CI — 18 tests silently orphaned. The script now runs vitest
 * with no file arguments, so the config's include decides coverage; this
 * guard fails if a suite exists that the script would skip.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function vitestSuites(directory = "tests") {
  const entries = await readdir(path.join(appRoot, directory), { withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (relative === "tests/e2e") continue;
      found.push(...(await vitestSuites(relative)));
    } else if (entry.name.endsWith(".test.ts")) {
      found.push(relative);
    }
  }
  return found.sort();
}

test("every vitest suite runs through npm test and the verify workflow", async () => {
  const [packageRaw, config, workflow] = await Promise.all([
    readFile(path.join(appRoot, "package.json"), "utf8"),
    readFile(path.join(appRoot, "vitest.config.mts"), "utf8"),
    readFile(path.join(appRoot, ".github/workflows/mental-load-tracker.yml"), "utf8"),
  ]);
  const { scripts } = JSON.parse(packageRaw);
  const suites = await vitestSuites();

  // A guard that inspects nothing passes for the wrong reason.
  assert.ok(suites.length >= 5, `expected to find the vitest suites, saw ${suites.length}`);
  assert.match(scripts.test, /npm run test:app/);
  assert.match(scripts.test, /npm run test:security/);
  assert.match(workflow, /npm run test:security/);

  const command = scripts["test:security"];
  assert.match(command, /\bvitest run\b/);

  const listed = command.split(/\s+/).filter((argument) => argument.endsWith(".test.ts"));
  if (listed.length === 0) {
    // A bare `vitest run` takes its file list from the config include.
    assert.match(config, /"tests\/\*\*\/\*\.test\.ts"/);
    assert.match(config, /"tests\/e2e\/\*\*"/);
  } else {
    const missing = suites.filter((suite) => !listed.includes(suite));
    assert.deepEqual(
      missing,
      [],
      `test:security lists ${listed.length} of ${suites.length} vitest suites; missing: ${missing.join(", ")}`,
    );
  }
});
