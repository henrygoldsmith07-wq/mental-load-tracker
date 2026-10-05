import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clusterByTopic,
  topicSimilarity,
  topicTokens,
} from "../src/lib/textSimilarity.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative) => fs.readFile(path.join(root, relative), "utf8");

test("shared topic matching keeps equivalent household wording together", () => {
  assert.deepEqual(
    topicTokens("Check school requirements"),
    ["school", "requirement"],
  );
  assert.ok(
    topicSimilarity(
      "School requirements",
      "Check school requirements for next week",
    ) >= 0.56,
  );
});

test("shared clustering keeps the established conservative threshold", () => {
  const clusters = clusterByTopic(
    [
      { text: "School requirements" },
      { text: "Check school requirements for next week" },
      { text: "Book dentist" },
    ],
    (item) => item.text,
  );

  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].items.length, 2);
  assert.equal(clusters[1].items.length, 1);
});

test("every recurrence surface derives identity from the one shared engine", async () => {
  const surfaces = {
    memory: await source("src/lib/memory.ts"),
    forecast: await source("src/lib/forecast.mjs"),
    patterns: await source("src/lib/patterns.mjs"),
    weekly: await source("src/lib/weekly.mjs"),
  };

  // Each surface must ask the engine, never re-derive a rhythm itself. This is
  // the invariant that stops two panels contradicting each other: if any of
  // these called clusterByTopic directly with its own threshold, the forecast
  // could call something a rhythm that the monthly review did not.
  //
  // `indexRhythms` counts as asking the engine: it is the engine's own export
  // for "capture id → rhythm", and `weekly.mjs` was previously rebuilding that
  // index inline — the exact body of the function it now calls.
  for (const [name, src] of Object.entries(surfaces)) {
    assert.match(
      src,
      /buildRhythms|indexRhythms/,
      `${name} must use the shared engine`,
    );
    assert.doesNotMatch(
      src,
      /clusterByTopic\s*\(/,
      `${name} must not cluster independently of the engine`,
    );
  }

  // No surface may carry its own stop-word list or synonym table: two lists
  // are two answers.
  for (const [name, src] of Object.entries(surfaces)) {
    assert.doesNotMatch(
      src,
      /const STOP_WORDS|const SYNONYMS/,
      `${name} must not define its own vocabulary`,
    );
  }

  // The vocabulary and the threshold now live in exactly one place.
  const [similarity, rhythm] = await Promise.all([
    source("src/lib/textSimilarity.mjs"),
    source("src/lib/rhythm.mjs"),
  ]);
  assert.match(rhythm, /RHYTHM_MATCH_THRESHOLD/);
  assert.match(similarity, /RHYTHM_MATCH_THRESHOLD|0\.56/);
});
