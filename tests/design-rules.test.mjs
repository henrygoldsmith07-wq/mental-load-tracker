/**
 * The 10 unslop rules (DESIGN_RULES.md), guarded where they can be checked
 * mechanically: no coloured left borders, no modal dialogs, no badge on a
 * normal state, and one loading skeleton across every async screen.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function componentSources() {
  const dir = path.join(appRoot, "src/components");
  const names = (await readdir(dir)).filter((name) => name.endsWith(".tsx"));
  const entries = await Promise.all(
    names.map(async (name) => [name, await readFile(path.join(dir, name), "utf8")]),
  );
  return entries;
}

test("no component draws a coloured left border or nests a modal", async () => {
  const sources = await componentSources();
  assert.ok(sources.length >= 20, `expected to inspect the components, saw ${sources.length}`);
  for (const [name, text] of sources) {
    assert.doesNotMatch(text, /border-l-|border-left|borderLeft/, `${name} has a left border`);
    assert.doesNotMatch(text, /role="dialog"|aria-modal="true"|<dialog/, `${name} opens a modal`);
  }
});

test("badges are not used on normal states", async () => {
  const sources = await componentSources();
  for (const [name, text] of sources) {
    assert.doesNotMatch(text, /className="pill"/, `${name} uses a pill badge`);
  }
});

test("every async screen uses the one loading skeleton", async () => {
  const screens = [
    ["Board.tsx", "src/components/Board.tsx"],
    ["board/page.tsx", "src/app/board/page.tsx"],
    ["page.tsx", "src/app/page.tsx"],
    ["HouseholdSettings.tsx", "src/components/HouseholdSettings.tsx"],
  ];
  for (const [name, relative] of screens) {
    const text = await readFile(path.join(appRoot, relative), "utf8");
    assert.match(text, /LoadingSkeleton/, `${name} does not use the shared skeleton`);
    assert.match(text, /role="status"/, `${name} lost its status region`);
  }
});
