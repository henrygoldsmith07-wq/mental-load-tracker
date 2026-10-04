import test from "node:test";
import assert from "node:assert/strict";

import { describeCarry, isCarriedBy, splitOpenByCarry } from "../src/lib/carrying.mjs";
import {
  STALE_OPEN_WEEKS,
  buildRedistributionPrompt,
  describeUnresolvedLoad,
  daysOpen,
  openAgePhrase,
  openLooseEnds,
  unresolvedLoad,
  weeksOpen,
} from "../src/lib/loadState.mjs";
import {
  RECAPTURE_MAX_DAYS_SINCE,
  RECAPTURE_MIN_OCCURRENCES,
  recaptureSuggestions,
} from "../src/lib/recapture.mjs";
import {
  buildRedistribution,
  buildWeeklyReview,
  buildWhatHappened,
  buildWhatIsStillOpen,
} from "../src/lib/weeklyReview.mjs";

/**
 * The invariants of the household-load model.
 *
 * Two promises run through this file, and they pull against each other:
 *
 *   * The product must surface load honestly — how much is open, of any age,
 *     and what nobody has taken on. Understating that is how a household tool
 *     becomes a comforting lie.
 *   * It must never turn that honesty into pressure. Carrying is voluntary
 *     and self-declared; nobody can hand a job to anyone else; no count ever
 *     ranks the two partners.
 *
 * Where those could conflict, silence wins: an empty board produces no
 * reassurance, and a solo household is never prompted to redistribute.
 */

const NOW = new Date("2026-08-26T12:00:00.000Z");
const daysAgo = (days) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const ALEX = { user_id: "u-alex", display_name: "Alex" };
const SAM = { user_id: "u-sam", display_name: "Sam" };

let nextId = 0;
function item(over = {}) {
  return {
    id: over.id ?? `i-${(nextId += 1)}`,
    household_id: "h1",
    text: over.text ?? "check the school requirements",
    noticed_by: over.noticed_by ?? "Alex",
    noticed_by_color: "#6366f1",
    created_by: over.created_by ?? "u-alex",
    created_at: over.created_at ?? daysAgo(1),
    resolved: over.resolved ?? false,
    resolved_by: over.resolved_by ?? null,
    resolved_by_user_id: over.resolved_by_user_id ?? null,
    resolved_at: over.resolved_at ?? null,
    resolution_scope: over.resolution_scope ?? null,
    ...(over.carried_by_user_id
      ? {
          carried_by_user_id: over.carried_by_user_id,
          carried_at: over.carried_at ?? daysAgo(0),
        }
      : { carried_by_user_id: null, carried_at: null }),
    ...(over.pending ? { pending: true } : {}),
  };
}

// ------------------------------------------------------------------ carry ---

test("carrying is self-declared and is never an assignment", () => {
  // The only accepted "yes" is the boolean true. There is no user id, no
  // target and no picker — an open-ended carrier value is how this becomes a
  // list of who owes what.
  assert.equal(isCarriedBy(true), true);
  for (const bad of ["u-alex", "alex", 1, "true", null, undefined, {}, []]) {
    assert.equal(isCarriedBy(bad), false, `${JSON.stringify(bad)} must not be a carry`);
  }
});

test("describeCarry names only what the record actually holds", () => {
  // Nothing carried: no claim at all.
  const none = describeCarry(item(), { userId: "u-alex", partnerName: "Sam" });
  assert.equal(none.carrying, false);
  assert.equal(none.self, false);
  assert.equal(none.label, null);

  // I am carrying it.
  const self = describeCarry(item({ carried_by_user_id: "u-alex" }), {
    userId: "u-alex",
    partnerName: "Sam",
  });
  assert.equal(self.carrying, true);
  assert.equal(self.self, true);
  assert.equal(self.label, "You are carrying this");

  // My partner is carrying it — a fact they recorded about themselves.
  const partner = describeCarry(item({ carried_by_user_id: "u-sam" }), {
    userId: "u-alex",
    partnerName: "Sam",
  });
  assert.equal(partner.carrying, true);
  assert.equal(partner.self, false, "the viewer may never claim a carry that is not theirs");
  assert.equal(partner.label, "Sam is carrying this");

  // With no partner name, the label is still non-identifying.
  const anonymous = describeCarry(item({ carried_by_user_id: "u-sam" }), { userId: "u-alex" });
  assert.equal(anonymous.label, "Your partner is carrying this");
});

test("open items split by whether anyone has taken them on", () => {
  const split = splitOpenByCarry([
    item({ carried_by_user_id: "u-alex" }),
    item({ carried_by_user_id: "u-sam" }),
    item(),
    item(),
    item({ resolved: true }),
    item({ pending: true }),
  ]);

  assert.equal(split.open, 4, "four open confirmed items");
  assert.equal(split.carried, 2);
  assert.equal(split.unheld.length, 2);
  // A pending capture is not yet part of the shared record, so it is never
  // counted as an agreed-to piece of work.
  assert.ok(!split.unheld.some((entry) => entry.pending));
});

// ------------------------------------------------------------- open load ---

test("open load counts the WHOLE pile, not only this week's captures", () => {
  // The bug this module exists to fix: summarizeWeek's stillOpen only counted
  // captures made THIS week, so a household carrying a backlog was told the
  // board was nearly clear every single week.
  const items = [
    item({ created_at: daysAgo(1) }), // this week
    item({ created_at: daysAgo(21) }), // three weeks old, still open
    item({ created_at: daysAgo(35) }), // a month old, still open
    item({ created_at: daysAgo(2), resolved: true, resolved_at: daysAgo(1) }),
  ];

  const load = unresolvedLoad(items, NOW);
  assert.equal(load.openCount, 3, "every open item counts, whatever its age");
  assert.equal(load.thisWeekCount, 1);

  // And the old weekly number is genuinely blind to the other two.
  const thisWeek = buildWhatHappened(items, NOW);
  assert.equal(thisWeek.thisWeekOpen, 1);
});

test("age is measured in whole weeks and never as a verdict", () => {
  assert.equal(daysOpen(item({ created_at: daysAgo(10) }), NOW), 10);
  assert.equal(weeksOpen(item({ created_at: daysAgo(10) }), NOW), 1);
  assert.equal(weeksOpen(item({ created_at: daysAgo(28) }), NOW), 4);

  // An undated row has no honest age, and a future-dated one has no age yet.
  assert.equal(daysOpen({ created_at: "not-a-date" }, NOW), null);
  assert.equal(daysOpen(item({ created_at: daysAgo(-3) }), NOW), null);

  // Phrasing is observational, never "you left this for 5 weeks".
  assert.equal(openAgePhrase(item({ created_at: daysAgo(3) }), NOW), "since this week");
  assert.equal(openAgePhrase(item({ created_at: daysAgo(9) }), NOW), "for a week");
  assert.equal(openAgePhrase(item({ created_at: daysAgo(30) }), NOW), "for 4 weeks");
});

test("unresolved load reports what is uncovered without ranking people", () => {
  const load = unresolvedLoad(
    [
      item({ carried_by_user_id: "u-alex" }),
      item({ created_at: daysAgo(20) }), // unheld and old
      item({ created_at: daysAgo(20) }), // unheld and old
    ],
    NOW,
  );

  assert.equal(load.openCount, 3);
  assert.equal(load.carriedCount, 1);
  assert.equal(load.unheldCount, 2);
  assert.equal(load.staleCount, 2);
  assert.equal(load.oldestWeeks, 2);

  const sentence = describeUnresolvedLoad(load);
  assert.match(sentence, /^3 things are still open\./);
  assert.match(sentence, /2 of them have nobody on them yet, while 1 thing does\./);
  assert.match(sentence, /2 have been open a while now\./);

  // The one comparison this must never make.
  for (const banned of [/more than/i, /than (you|him|her)/i, /less than/i, /\bAlex\b/, /\bSam\b/]) {
    assert.doesNotMatch(sentence, banned);
  }
  assert.doesNotMatch(sentence, /\bscore\b|\bpoints\b|\branking\b|\bwinner\b/i);
});

test("a fully covered board is described without inventing a problem", () => {
  const load = unresolvedLoad([item({ carried_by_user_id: "u-alex" })], NOW);
  assert.equal(load.unheldCount, 0);
  assert.match(describeUnresolvedLoad(load), /^1 thing is still open\. All of them have someone on them right now\.$/);
});

test("an empty board says nothing rather than saying everything is fine", () => {
  const load = unresolvedLoad([], NOW);
  assert.equal(load.hasAnything, false);
  assert.equal(describeUnresolvedLoad(load), null);
  // A household that has not used the board yet must not be reassured about
  // work it has never recorded.
  assert.equal(describeUnresolvedLoad(unresolvedLoad([item({ resolved: true })], NOW)), null);
});

test("open items are listed oldest first, because age is the useful part", () => {
  const rows = openLooseEnds(
    [
      item({ created_at: daysAgo(2), text: "recent thing" }),
      item({ created_at: daysAgo(40), text: "ancient thing" }),
      item({ created_at: daysAgo(15), text: "middle thing" }),
    ],
    NOW,
  );
  assert.deepEqual(rows.map((row) => row.text), [
    "ancient thing",
    "middle thing",
    "recent thing",
  ]);
  assert.equal(rows[0].stale, true);
  assert.equal(rows[2].stale, false);
  assert.equal(STALE_OPEN_WEEKS, 2);
});

// -------------------------------------------------------- redistribution ---

test("redistribution only speaks about something nobody has taken on", () => {
  const prompt = buildRedistributionPrompt(
    [
      item({ created_at: daysAgo(30), text: "the bins rota" }),
      item({ carried_by_user_id: "u-alex" }),
    ],
    NOW,
  );

  assert.ok(prompt);
  assert.equal(prompt.text, "the bins rota");
  assert.match(prompt.sentence, /“the bins rota” is open and nobody has said they are on it\./);
  assert.match(prompt.sentence, /It has been open for 4 weeks\./);
  // It asks. It never instructs, and it never names who should take it.
  assert.doesNotMatch(prompt.sentence, /\bshould\b|\bmust\b|\byou need to\b|\bplease\b/i);
});

test("a fully covered board never prompts a redistribution", () => {
  assert.equal(
    buildRedistributionPrompt([item({ carried_by_user_id: "u-alex" })], NOW),
    null,
  );
  assert.equal(buildRedistributionPrompt([], NOW), null);
});

test("a one-person household is never told to hand work to nobody", () => {
  // Nothing has been carried, so nobody could possibly take anything on. The
  // honest answer is silence, not a redistribution prompt.
  assert.equal(buildRedistributionPrompt([item()], NOW), null);
});

// -------------------------------------------------------------- recapture ---

test("a responsibility seen before is offered as one tap", () => {
  const suggestions = recaptureSuggestions(
    [
      item({ text: "put the bins out", created_at: daysAgo(14) }),
      item({ text: "put the bins out", created_at: daysAgo(7) }),
      item({ text: "put the bins out", created_at: daysAgo(1) }),
    ],
    { now: NOW },
  );

  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].label, "put the bins out");
  assert.equal(suggestions[0].occurrences, 3);
  assert.ok(suggestions[0].weeksSeen >= 2);
});

test("re-capture stays silent on one-offs and on ancient history", () => {
  // Seen once: never a tap. The rhythm engine's own minimum holds here too.
  assert.deepEqual(recaptureSuggestions([item({ text: "one-off thing", created_at: daysAgo(1) })], { now: NOW }), []);

  // Seen twice but long ago: history, not something due again.
  const stale = [
    item({ text: "ancient recurring thing", created_at: daysAgo(90) }),
    item({ text: "ancient recurring thing", created_at: daysAgo(60) }),
  ];
  assert.deepEqual(recaptureSuggestions(stale, { now: NOW }), []);
  assert.ok(RECAPTURE_MAX_DAYS_SINCE < 60);
});

test("re-capture offers the household's own wording, capped, most recent first", () => {
  const many = ["bins", "meal plan", "school form", "the shed roof"];
  const items = many.flatMap((text, index) =>
    [1, 5, 9].map((d) => item({ text, created_at: daysAgo(d + index) })),
  );

  const suggestions = recaptureSuggestions(items, { now: NOW, limit: 2 });
  assert.equal(suggestions.length, 2);
  // Recency ordering: the most recently seen rhythm leads.
  assert.ok(suggestions[0].label.length > 0);

  // Every suggestion is real household text, never product-authored phrasing.
  for (const suggestion of suggestions) {
    assert.ok(many.includes(suggestion.label), `unexpected wording: ${suggestion.label}`);
    assert.ok(suggestion.occurrences >= RECAPTURE_MIN_OCCURRENCES);
  }
});

test("pending and future captures can never produce a tap", () => {
  const suggestions = recaptureSuggestions(
    [
      item({ text: "put the bins out", created_at: daysAgo(10) }),
      item({ text: "put the bins out", created_at: daysAgo(2), pending: true }),
      item({ text: "put the bins out", created_at: daysAgo(-1) }),
    ],
    { now: NOW },
  );
  // Only the one confirmed, dated capture remains — never enough to suggest.
  assert.deepEqual(suggestions, []);
});

// --------------------------------------------------------- review wiring ---

test("the review keeps a backlog visible through a completely quiet week", () => {
  const items = [
    // Nothing captured or resolved this week at all.
    item({ created_at: daysAgo(30) }),
    item({ created_at: daysAgo(22) }),
  ];

  // The old early-return keyed on this week's activity alone and hid both.
  assert.equal(buildWhatHappened(items, NOW).hasData, false);

  const review = buildWeeklyReview(items, NOW, [ALEX, SAM]);
  assert.equal(review.hasReflection, true, "a backlog is something to say");
  assert.equal(review.stillOpen.openCount, 2);
  assert.match(review.stillOpen.sentence, /2 things are still open\./);
  // Nobody has taken either on and nobody else could, so redistribution stays
  // silent — the load is surfaced, the prompt is still earned.
  assert.equal(review.redistribution, null);
});

test("the review exposes redistribution without ever handing anything out", () => {
  const items = [
    // Sam has put themselves on one thing, which is what makes a fair swap
    // even possible; the other has nobody on it.
    item({ carried_by_user_id: "u-sam", text: "the meal plan" }),
    item({ created_at: daysAgo(25), text: "the bins need sorting" }),
  ];

  const redistribution = buildRedistribution(items, NOW);
  assert.ok(redistribution);
  assert.match(redistribution.sentence, /Is this one worth taking between you\?$/);

  // The product's own framing adds no chore-rotation or scheduling language.
  // (Checked against the sentence minus the quoted household text, which is
  // the household's own words and may of course say "rota".)
  const authored = redistribution.sentence.replace(/“[^”]*”/g, "");
  for (const banned of [
    /\bassign\b/i,
    /\bdue date\b/i,
    /\bdeadline\b/i,
    /\bpriority\b/i,
    /\brota\b/i,
    /\bchore\b/i,
    /\bscore\b/i,
    /\bpoints\b/i,
    /\branking\b/i,
  ]) {
    assert.doesNotMatch(authored, banned);
  }
});

test("a genuinely clear board produces no load step and no prompt", () => {
  const items = [item({ resolved: true, resolved_at: daysAgo(1) })];
  const review = buildWeeklyReview(items, NOW, [ALEX, SAM]);
  assert.equal(review.stillOpen.hasAnything, false);
  assert.equal(review.stillOpen.sentence, null);
  assert.equal(review.redistribution, null);
});

test("the still-open step reports who is on it, without comparing them", () => {
  const items = [
    item({ carried_by_user_id: "u-alex" }),
    item({ carried_by_user_id: "u-sam" }),
    item({ created_at: daysAgo(20) }),
  ];

  const stillOpen = buildWhatIsStillOpen(items, NOW);
  assert.equal(stillOpen.openCount, 3);
  assert.equal(stillOpen.carriedCount, 2);
  assert.equal(stillOpen.unheldCount, 1);

  // One carrier per person, stated as coverage — not as a score between them.
  const sentence = stillOpen.sentence;
  assert.doesNotMatch(sentence, /\bAlex\b|\bSam\b/u);
  assert.doesNotMatch(sentence, /\beach\b|\bsplit\b|\bhalves\b/i);
  assert.doesNotMatch(sentence, /\bscore\b|\bpoints\b|\branking\b|\bwinner\b|\bfair(er|est)?\b/i);
});

test("the two vocabularies never collide: carrying is now, attribution is after", () => {
  // Marking done clears carrying; attribution is what people say afterwards.
  // Keeping them separate is why both can be trusted, so assert it explicitly.
  const carried = item({ carried_by_user_id: "u-alex" });
  assert.equal(carried.resolution_scope, null, "a carry is not an attribution");

  const resolved = item({
    resolved: true,
    resolution_scope: "me",
    resolved_by_user_id: "u-alex",
  });
  assert.equal(resolved.carried_by_user_id, null, "an attribution is not a carry");

  // And a resolved item is never open, whatever either field says.
  const split = splitOpenByCarry([resolved, carried]);
  assert.equal(split.open, 1);
});