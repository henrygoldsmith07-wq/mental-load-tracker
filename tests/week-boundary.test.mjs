import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { weekKeyOf } from "../src/lib/rhythm.mjs";
import { reviewWeekKey } from "../src/lib/reviewProgress.mjs";
import { weekKey } from "../src/lib/reviewPulse.mjs";
import { buildStudyTimeline } from "../src/lib/study.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative) => fs.readFile(path.join(root, relative), "utf8");

/**
 * Fixtures are built from LOCAL components on purpose. Week boundaries are
 * local, so a UTC fixture shifts by a day on a machine ahead of UTC and the
 * test passes locally while failing in CI.
 */
const local = (year, month, day, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute);

async function sourceFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await sourceFiles(full)));
    } else if (/\.(ts|tsx|mjs|mts)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

test("no surface recomputes the week boundary for itself", async () => {
  const files = await sourceFiles(path.join(root, "src"));

  // The one legitimate implementation lives in the rhythm engine. Every other
  // surface must read it: a second copy of "the week starts on Sunday" is how
  // a member-week splits in two inside the metrics, and how the review's own
  // progress record and its pulse end up disagreeing about which week a
  // person is in.
  for (const file of files) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (relative === "src/lib/rhythm.mjs") continue;
    const text = await fs.readFile(file, "utf8");
    assert.doesNotMatch(
      text,
      /setDate\([^;]*getDay\(\)/,
      `${relative} must not compute the start of the week itself`,
    );
  }
});

test("the surfaces that used to keep their own week copy read the one definition", async () => {
  const surfaces = {
    "src/lib/date.ts": "startOfWeek",
    "src/lib/memory.ts": "weekLabel",
    "src/lib/reviewProgress.mjs": "reviewWeekKey",
    "src/lib/reviewPulse.mjs": "weekKey",
    "src/lib/study.mjs": "buildStudyTimeline",
    "src/lib/server/signals.ts": "weekKeyOf",
    "src/components/WeeklyReview.tsx": "weekOfLabel",
  };

  for (const [file, symbol] of Object.entries(surfaces)) {
    const text = await source(file);
    assert.match(
      text,
      /weekKeyOf/,
      `${file} must read the one week definition for ${symbol}`,
    );
  }
});

test("every week key the product publishes agrees with the one week definition", () => {
  // A Sunday, a Monday, the last day of a week, and both ends of a
  // daylight-saving shift in a European zone. The shift is the interesting
  // one: a week boundary computed in UTC moves by an hour across it, and a
  // boundary that moves is a week that is sometimes six days long.
  const moments = [
    local(2026, 8, 23, 0, 0),
    local(2026, 8, 23, 23, 59),
    local(2026, 8, 24, 0, 0),
    local(2026, 8, 29, 23, 59),
    local(2026, 8, 30, 0, 0),
    local(2026, 3, 29, 0, 30),
    local(2026, 3, 29, 2, 30),
    local(2026, 10, 25, 0, 30),
    local(2026, 10, 25, 2, 30),
    local(2026, 1, 1, 12, 0),
    local(2025, 12, 31, 12, 0),
  ];

  for (const moment of moments) {
    const expected = weekKeyOf(moment);
    assert.equal(reviewWeekKey(moment), expected, `reviewWeekKey disagrees at ${moment}`);
    assert.equal(weekKey(moment), expected, `weekKey disagrees at ${moment}`);
  }

  // A Sunday belongs to the week that starts that day, not the one before it.
  assert.equal(weekKeyOf(local(2026, 8, 23)), "2026-08-23");
  assert.equal(weekKeyOf(local(2026, 8, 29)), "2026-08-23");
  assert.equal(weekKeyOf(local(2026, 8, 30)), "2026-08-30");
});

test("the review's week key and the pulse's week key cannot drift apart", () => {
  // These are two separate records about the same person: whether they
  // finished this week's review, and how the week felt. If one of them
  // changed its idea of when a week starts, a finished review would stop
  // matching the week it was finished in.
  for (let month = 1; month <= 12; month += 1) {
    const moment = local(2026, month, 15, 10, 0);
    assert.equal(reviewWeekKey(moment), weekKey(moment));
  }
});

test("the study timeline counts the same week the rest of the product does", () => {
  const now = local(2026, 8, 26, 9, 0);
  const timeline = buildStudyTimeline(
    [
      { week: weekKeyOf(local(2026, 8, 20)), clarity: 3, followThrough: 3, probe: "a" },
      { week: weekKeyOf(local(2026, 8, 13)), clarity: 3, followThrough: 3, probe: "b" },
    ],
    now,
  );

  assert.ok(timeline.weeks.length >= 2);
  assert.equal(timeline.weeks[0].week, weekKeyOf(local(2026, 8, 13)));
  assert.equal(timeline.weeks[1].week, weekKeyOf(local(2026, 8, 20)));
});

test("the review's week label starts on the same Sunday the engine does", async () => {
  const memory = await source("src/lib/memory.ts");
  assert.match(memory, /weekKeyOf\(now\)/);
  assert.doesNotMatch(
    memory,
    /anchor\.setDate\(anchor\.getDate\(\) - anchor\.getDay\(\)\)/,
    "the week label must not compute its own Sunday",
  );
});

test("the review's pulse and progress follow the screen clock, not a second one", async () => {
  const [pulse, review] = await Promise.all([
    source("src/components/ReviewPulse.tsx"),
    source("src/components/WeeklyReview.tsx"),
  ]);

  // AGENTS.md: "No surface may read the clock for itself. `new Date()` inside a
  // component is a second clock, and the board and the review are on the same
  // screen." The pulse and the review's progress record are both keyed on the
  // week, so a second clock could stamp the check-in or the prune against a
  // different week than the one the review is showing.
  assert.match(pulse, /import \{ useClock \} from "@\/lib\/ClockProvider";/);
  assert.match(pulse, /const now = useClock\(\);/);
  assert.doesNotMatch(pulse, /new Date\(\s*\)/, "the pulse must not read the clock for itself");
  assert.doesNotMatch(pulse, /Date\.now\(\)/, "the pulse must not read the clock for itself");
  assert.match(pulse, /recordReviewOpened\(storage, now, storageKey\)/);
  assert.match(pulse, /needsPulse\(records, now\)/);
  assert.match(pulse, /skipCheckIn\(window\.localStorage, now, storageKey\)/);
  assert.match(pulse, /submitCheckIn\([\s\S]*?\bnow,\s*storageKey,?\s*\)/);

  assert.match(review, /pruneReviewProgress\(stored, now\)/);
  assert.doesNotMatch(review, /new Date\(\s*\)/, "the review must not read the clock for itself");
  assert.doesNotMatch(review, /Date\.now\(\)/, "the review must not read the clock for itself");
});

test("no component reads the clock for itself", async () => {
  // AGENTS.md: "No surface may read the clock for itself. `new Date()` inside
  // a component is a second clock, and the board and the review are on the
  // same screen." The provider is the only place a clock is read; every
  // component takes its time from `useClock()`. Parsing a stored timestamp
  // (`new Date(iso)`) is not a clock read and is allowed.
  const files = await sourceFiles(path.join(root, "src/components"));
  for (const file of files) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    const text = await fs.readFile(file, "utf8");
    assert.doesNotMatch(text, /new Date\(\s*\)/, `${relative} must not read the clock for itself`);
    assert.doesNotMatch(text, /Date\.now\(\)/, `${relative} must not read the clock for itself`);
  }
});

test("the invite panel, activation nudge and recapture chips follow the screen clock", async () => {
  const [invite, nudge, board] = await Promise.all([
    source("src/components/InvitePanel.tsx"),
    source("src/components/WaitingForPartner.tsx"),
    source("src/components/Board.tsx"),
  ]);

  // The invite status decides whether the prominent "Copy this link now"
  // block is shown. It used to compare against `Date.now()`, so an invitation
  // that expired while the panel was open stayed "Active" until an unrelated
  // re-render — and the panel disagreed with the rest of the screen about
  // what time it was.
  assert.match(invite, /import \{ useClock \} from "@\/lib\/ClockProvider";/);
  assert.match(invite, /const now = useClock\(\);/);
  assert.match(invite, /invitationStatus\(shownInvite, now\)/);
  assert.match(invite, /invitationStatus\(invitation, now\)/);

  // The nudge's fortnight-long decline is read and written against the
  // screen's clock, not a second one.
  assert.match(nudge, /import \{ useClock \} from "@\/lib\/ClockProvider";/);
  assert.match(nudge, /const now = useClock\(\);/);
  assert.match(
    nudge,
    /isNudgeDismissed\(readNudgeDismissal\(window\.localStorage, storageKey\), now\)/,
  );
  assert.match(nudge, /dismissNudge\(window\.localStorage, storageKey, now\)/);

  // Recapture chips are memoised on the item list; without the clock in the
  // call and the dependency list they were frozen at the real time of the
  // last item change, so a chip whose rhythm went stale stayed offered.
  assert.match(board, /recaptureSuggestionsFor\(confirmedItems, \{ now \}\)/);
  assert.match(board, /\[confirmedItems, now\],/);
});

test("the check-in's week follows the clock it is given, not the real one", async () => {
  const pulse = await import("../src/lib/reviewPulse.mjs");
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const saturdayLate = local(2026, 8, 29, 23, 59);
  const sundayEarly = local(2026, 8, 30, 0, 1);

  // Opened in the old week: the new week's check-in is not offered until the
  // review for that week is opened. A component reading its own clock would
  // ask the new week's question while the old week is still on screen.
  const records = pulse.recordReviewOpened(storage, saturdayLate);
  assert.equal(pulse.needsPulse(records, saturdayLate), true);
  assert.equal(pulse.needsPulse(records, sundayEarly), false);
});
