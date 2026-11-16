/**
 * A capture stamped a few hundred milliseconds after a later render's clock
 * read is simply "now", not clock skew. Every surface that reads household
 * history must keep it. Earlier versions of the rhythm engine, the
 * longitudinal view and the quiet forecast each dropped it on sight, so a
 * household could see a thing on the board and be told it had no rhythm, no
 * noticing history and no pattern.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { buildRhythms } from "../src/lib/rhythm.mjs";
import { buildNoticeBalance } from "../src/lib/longitudinal.mjs";
import { findQuietForecast } from "../src/lib/patterns.mjs";

const NOW = new Date("2026-08-24T12:00:00.000Z"); // a Monday
const JUST_AHEAD = new Date(NOW.getTime() + 200).toISOString();
const WEEK = 7 * 86_400_000;

const capture = (id, text, createdAt) => ({ id, text, created_at: createdAt });

test("a capture 200ms ahead of the clock still forms a rhythm", () => {
  const items = [
    capture("a", "Put the bins out", new Date(NOW.getTime() - WEEK).toISOString()),
    capture("b", "Put the bins out", JUST_AHEAD),
  ];

  const rhythms = buildRhythms(items, { now: NOW });
  const bins = rhythms.find((rhythm) => rhythm.label.includes("bins"));
  assert.equal(bins?.occurrences, 2);

  // Real skew is still refused, which is what this guard exists for.
  const skewed = [capture("c", "Put the bins out", new Date(NOW.getTime() + 3_600_000).toISOString())];
  assert.equal(buildRhythms(skewed, { now: NOW }).length, 0);
});

test("a capture 200ms ahead of the clock is still counted in the history", () => {
  const items = [
    capture("a", "Put the bins out", new Date(NOW.getTime() - WEEK).toISOString()),
    capture("b", "Put the bins out", JUST_AHEAD),
  ];

  const balance = buildNoticeBalance(items, { now: NOW });
  assert.equal(balance.facts.find((fact) => fact.id === "captures-total")?.value, 2);
});

test("a capture 200ms ahead of the clock still counts towards a forecast", () => {
  const monday = (weeksAgo, hour) => {
    const date = new Date(NOW.getTime() - weeksAgo * WEEK);
    date.setUTCHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  const items = [
    capture("a", "Put the bins out", monday(1, 20)),
    capture("b", "Put the bins out", monday(2, 20)),
    capture("c", "Pack the lunches", new Date(NOW.getTime() - 6 * 86_400_000).toISOString()),
    capture("d", "Put the bins out", JUST_AHEAD),
  ];

  const forecast = findQuietForecast(items, NOW);
  assert.ok(forecast, "the four captures include one only 200ms ahead");
  assert.equal(forecast.count, 3);
});
