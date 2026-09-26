import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONSENT_KEY,
  decideStudyConsent,
  readStudyConsent,
  withdrawStudyConsent,
} from "../src/lib/studyConsent.mjs";
import { forecastUpcomingWork } from "../src/lib/forecast.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative) => fs.readFile(path.join(root, relative), "utf8");

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test("research assignment requires explicit device consent", () => {
  const storage = memoryStorage();
  assert.equal(readStudyConsent(storage), "undecided");
  assert.equal(decideStudyConsent(storage, "granted"), true);
  assert.equal(storage.getItem(CONSENT_KEY), "granted");
  assert.equal(readStudyConsent(storage), "granted");
  assert.equal(withdrawStudyConsent(storage), true);
  assert.equal(readStudyConsent(storage), "undecided");
});

test("the pre-reveal gate covers all study insight surfaces", async () => {
  const [board, digest] = await Promise.all([
    source("src/components/Board.tsx"),
    source("src/components/WeeklyDigest.tsx"),
  ]);

  assert.match(board, /<StudyPanel/);
  assert.match(board, /studyArmState === "insight" && !reviewPulsePending/);
  assert.match(board, /studyActive=\{studyActive\}/);
  assert.doesNotMatch(board, /studyArmState === "insight" \|\| studyArmState === null/);
  assert.match(board, /showInsightSurfaces &&/);
  assert.match(board, /<InvisibleWorkMemory/);
  assert.match(board, /<QuietForecast/);
  assert.match(digest, /!pulsePending && \(!studyActive \|\| studyArm === "insight"\)/);
  assert.doesNotMatch(digest, /answer the check-in first to try it from memory/);
});

test("quiet forecast needs three separate weeks before predicting", () => {
  const now = new Date(2026, 8, 23, 12);
  const capture = (daysAgo) => {
    const at = new Date(now);
    at.setDate(at.getDate() - daysAgo);
    return { text: "Put bins out", created_at: at.toISOString() };
  };

  assert.deepEqual(forecastUpcomingWork([capture(2), capture(9)], now), []);
  assert.equal(forecastUpcomingWork([capture(2), capture(9), capture(16)], now).length, 1);
});


test("pending state is closed until the pulse has hydrated", async () => {
  const [digest, pulse] = await Promise.all([
    source("src/components/WeeklyDigest.tsx"),
    source("src/components/ReviewPulse.tsx"),
  ]);
  assert.match(digest, /useState\(true\)/);
  assert.match(pulse, /if \(ready\) onPendingChange\?\.\(ask\)/);
});
