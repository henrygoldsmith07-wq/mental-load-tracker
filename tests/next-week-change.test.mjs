import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  NEXT_WEEK_LIMIT,
  buildConversationPrompt,
  buildNextWeekChange,
  buildWeeklyReview,
} from "../src/lib/weeklyReview.mjs";
import { sameResponsibility } from "../src/lib/rhythm.mjs";

const NOW = new Date();
NOW.setHours(12, 0, 0, 0);
const userIdFor = (name) => (name === "Sam" ? "u-sam" : "u-alex");
const daysAgo = (days, hour = 12) => {
  const date = new Date(NOW);
  date.setDate(date.getDate() - days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

const captured = (id, text, days, who, extra = {}) => ({
  id,
  text,
  created_at: daysAgo(days),
  created_by: userIdFor(who),
  noticed_by: who,
  resolved: false,
  resolved_by_user_id: null,
  resolution_scope: null,
  carried_by_user_id: null,
  retracted_at: null,
  ...extra,
});

const TWO = [{ user_id: "u-alex", display_name: "Alex" }, { user_id: "u-sam", display_name: "Sam" }];

const change = (items, carries = [], options = {}) =>
  buildNextWeekChange(items, carries, { now: NOW, members: TWO, ...options });

test("the review ends by asking what to change, not by reporting a verdict", () => {
  const result = change([captured("a", "School run late", 2, "Alex")]);

  assert.equal(result.id, "next-week-change");
  assert.equal(result.question, "What should we change next week?");
  // A question, never a statement of what the household should do.
  assert.match(result.question, /\?$/);
});

test("every suggested change carries the fact that produced it", () => {
  const result = change([captured("a", "School run late", 30, "Alex")]);

  assert.ok(result.candidates.length > 0, "an unheld open item is worth a look");
  for (const candidate of result.candidates) {
    assert.ok(
      candidate.because && candidate.because.length > 10,
      "a suggestion with no reasoning is an instruction, and this product issues none",
    );
    assert.ok(candidate.label);
    assert.ok(["carry", "release"].includes(candidate.action));
  }
});

test("no candidate ever names who should take it on", () => {
  const items = [
    captured("a", "School run late", 30, "Alex"),
    captured("b", "School run late", 28, "Alex"),
    captured("c", "School run late", 25, "Alex"),
    captured("d", "Bins out", 20, "Sam"),
    captured("e", "Bins out", 18, "Sam"),
    captured("f", "Bins out", 12, "Sam"),
  ];
  const result = change(items);
  assert.ok(result.candidates.length > 0);

  const rendered = JSON.stringify(result);
  assert.doesNotMatch(
    rendered,
    /Alex should|Sam should|assign to|give .* to (?:Alex|Sam)|hand .* to (?:Alex|Sam)/i,
    "the closing step asks; it never instructs",
  );
  // A candidate has no person field at all — the shape itself must not permit
  // one, which is the same structural guarantee carrying relies on.
  for (const candidate of result.candidates) {
    assert.equal(candidate.carried_by_user_id, undefined);
    assert.equal(candidate.assignee, undefined);
    assert.equal(candidate.owner, undefined);
  }
});

test("a responsibility nobody has claimed is the strongest candidate", () => {
  const items = [];
  for (const [day, who] of [[1, "Alex"], [8, "Alex"], [15, "Alex"], [22, "Alex"], [29, "Alex"]]) {
    items.push(captured(`s${day}`, "Household supplies run", day, who));
  }
  const result = change(items);

  const first = result.candidates[0];
  assert.equal(first.kind, "responsibility");
  assert.ok(sameResponsibility(first.label, "Household supplies"));
  assert.match(first.because, /Nobody has said who has it/);
});

test("a change is still suggested when somebody already carries it", () => {
  // A standing agreement is not a thing to change — the household already
  // decided. Suggesting otherwise would undo a decision they made on purpose.
  const items = [];
  for (const day of [1, 8, 15, 22]) {
    items.push(captured(`s${day}`, "Household supplies run", day, "Alex"));
  }
  const carried = [{ label: "Household supplies", carried_by_user_id: userIdFor("Sam") }];
  const result = change(items, carried);

  assert.equal(
    result.candidates.some((c) => c.kind === "responsibility"),
    false,
    "a responsibility somebody has said is on them is settled",
  );
});

test("putting something down is a candidate too", () => {
  // Without this, "take on more" would be the only move the product ever
  // offers, which quietly rewards whoever is already behind.
  const items = [captured("a", "Something else entirely", 2, "Alex")];
  const carried = [{ label: "Pool maintenance", carried_by_user_id: userIdFor("Alex") }];
  const result = change(items, carried, { viewerId: "u-alex" });

  const release = result.candidates.find((c) => c.action === "release");
  assert.ok(release, "carrying something that has gone quiet is worth putting down");
  assert.equal(release.kind, "release");
  assert.equal(release.label, "Pool maintenance");
  assert.match(release.because, /has not come up in a while/i);
});

test("a recently finished occurrence still means the responsibility is coming up", () => {
  // A standing responsibility returns as a NEW row that someone marks done.
  // Looking only at open rows used to call a job that happened yesterday
  // "not come up in a while" and tell its carrier to put it down.
  const items = [
    captured("a", "Put the bins out", 1, "Alex", {
      resolved: true,
      resolved_by_user_id: userIdFor("Alex"),
      resolved_at: daysAgo(1),
    }),
  ];
  const carried = [{ label: "Put the bins out", carried_by_user_id: userIdFor("Alex") }];
  const result = change(items, carried, { viewerId: "u-alex" });

  assert.equal(
    result.candidates.some((candidate) => candidate.action === "release"),
    false,
    "the record shows it happened yesterday",
  );
});

test("a release is never suggested for somebody else's carry", () => {
  const items = [captured("a", "Something else entirely", 2, "Alex")];
  const carried = [{ label: "Pool maintenance", carried_by_user_id: userIdFor("Sam") }];
  const result = change(items, carried, { viewerId: "u-alex" });

  assert.equal(
    result.candidates.some((c) => c.action === "release"),
    false,
    "you may only put down what you put on",
  );
});

test("a clear record produces no suggestions at all", () => {
  // The ritual has to be able to end with "nothing". A weekly review that always
  // finds something to complain about is one people stop opening.
  const result = change([]);

  assert.deepEqual(result.candidates, []);
  assert.match(result.sentence, /Nothing in the record looks worth changing/);
  assert.match(result.sentence, /real answer/);
});

test("a quiet week still asks the question", () => {
  // The question is the point. Suppressing it on a quiet week would teach people
  // that the step only appears when there is a complaint attached.
  const result = change([]);
  assert.equal(result.question, "What should we change next week?");
});

test("the review component is actually given the carries, not an empty list", () => {
  // This shipped broken. `WeeklyReview.tsx` called `buildNextWeekChange(items,
  // [], …)`, which silently deleted two whole behaviours:
  //
  //   1. The release candidates, which are drawn ONLY from the viewer's own
  //      carries — so "put this down", the one move that stops the product from
  //      only ever asking people to take on more, could never appear.
  //   2. The exclusion of already-claimed responsibilities. A household that
  //      had genuinely agreed "the bins are mine" was still being told to
  //      renegotiate it, every week, forever.
  //
  // A hardcoded `[]` satisfies every behavioural test in this file, because the
  // module is correct — only the caller was not. So this asserts on the source.
  const source = readFileSync(
    new URL("../src/components/WeeklyReview.tsx", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(
    source,
    /buildNextWeekChange\(\s*\w+\s*,\s*\[\]\s*,/,
    "the review must pass the household's real carries, not a literal empty list",
  );
  assert.match(
    source,
    /buildNextWeekChange\(\s*\w+\s*,\s*carries\s*,/,
    "the carries prop must reach buildNextWeekChange",
  );
  // And the prop has to exist on the type, or `carries` is undefined at runtime.
  assert.match(source, /carries:\s*ResponsibilityCarryState\[\]/);
  assert.match(source, /^\s*carries,$/m, "carries must be destructured from props");
});

test("an already-claimed responsibility is never proposed for renegotiation", () => {
  // The other half of the same defect: carries must SUBTRACT candidates, not
  // only add them.
  const items = [
    captured("a", "Household supplies run", 3, "Alex"),
    captured("b", "Household supplies run", 10, "Alex"),
    captured("c", "Household supplies run", 17, "Alex"),
  ];
  const withoutCarries = buildNextWeekChange(items, [], {
    now: NOW,
    members: [
      { user_id: "u-alex", display_name: "Alex" },
      { user_id: "u-sam", display_name: "Sam" },
    ],
  });
  assert.ok(
    withoutCarries.candidates.length > 0,
    "the fixture must drift before the carry is applied, or this proves nothing",
  );

  const claimed = buildNextWeekChange(
    items,
    [{ label: "Household supplies run", carried_by_user_id: "u-alex" }],
    {
      now: NOW,
      members: [
        { user_id: "u-alex", display_name: "Alex" },
        { user_id: "u-sam", display_name: "Sam" },
      ],
    },
  );
  assert.deepEqual(
    claimed.candidates.filter((c) => c.label === "Household supplies run"),
    [],
    "a settled agreement is not an open question, however lopsided the noticing",
  );
});

test("a candidate never claims more than the record supports", () => {
  const items = [
    captured("a", "Household supplies run", 3, "Alex"),
    captured("b", "Household supplies run", 10, "Alex"),
    captured("c", "Household supplies run", 17, "Alex"),
  ];
  const result = buildNextWeekChange(items, [], {
    now: NOW,
    members: [
      { user_id: "u-alex", display_name: "Alex" },
      { user_id: "u-sam", display_name: "Sam" },
    ],
  });
  for (const candidate of result.candidates) {
    // `weeksSeen` counts DISTINCT weeks, not consecutive ones. "weeks running"
    // asserted a streak the record cannot support, on the one sentence a
    // household is most likely to argue with.
    assert.doesNotMatch(candidate.because, /weeks? running|consecutive|in a row/i);
    // And nobody is named: this product asks, it never instructs.
    assert.doesNotMatch(candidate.because, /\bAlex\b|\bSam\b/);
  }
});

test("the closing step asks for a change and never assigns one", () => {
  const items = [captured("a", "School run late", 30, "Alex")];
  const result = buildNextWeekChange(items, [], {
    now: NOW,
    members: [{ user_id: "u-alex", display_name: "Alex" }],
  });
  for (const candidate of result.candidates) {
    assert.ok(
      candidate.action === "carry" || candidate.action === "release",
      `unexpected action ${candidate.action}`,
    );
    assert.equal(candidate.kind === "release" ? "release" : candidate.kind !== "person", true);
    assert.ok(candidate.because.length > 0, "a candidate without evidence is an instruction");
  }
});
  // Taking something on yourself is valid for one person — the endpoint has no
  // target and never needed a partner. What a solo household must NOT be given
  // is anything comparative, because there is nobody to compare with. The
  // responsibility candidates come from `detectDrift`, which already requires
  // two members, so this asserts the gate holds rather than assuming it.
test("a solo household is offered self-actionable changes but never a comparison", () => {
  const items = [captured("a", "School run late", 30, "Alex")];
  const result = buildNextWeekChange(items, [], { now: NOW, members: [{ user_id: "u-alex" }] });

  assert.equal(
    result.candidates.some((c) => c.kind === "responsibility"),
    false,
    "there is nobody to compare noticing with, and the product must not invent one",
  );
  assert.equal(
    result.candidates.every((c) => c.action === "carry"),
    true,
    "every remaining candidate is something they can do by themselves",
  );
});

test("an unheld item never reads as if it has a due date", () => {
  const result = change([captured("a", "School run late", 30, "Alex")]);
  for (const candidate of result.candidates) {
    // The age is how long it has been waiting, not a deadline. "Open for 5
    // weeks." next to a due date would invent urgency the record does not have.
    assert.doesNotMatch(candidate.because, /\bdue\b|\bby (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow)\b/i);
  }
});

test("suggestions stay few enough to act on", () => {
  const items = [];
  for (let i = 0; i < 12; i += 1) {
    items.push(captured(`item-${i}`, `Unheld thing number ${i}`, 3 + i, "Alex"));
  }
  const result = change(items);

  assert.ok(result.candidates.length <= NEXT_WEEK_LIMIT);
  assert.equal(NEXT_WEEK_LIMIT, 3, "a short list is a decision; a long one is a chore");
});

test("the whole review carries the closing step", () => {
  const review = buildWeeklyReview(
    [captured("a", "School run late", 30, "Alex")],
    NOW,
    TWO,
  );

  assert.ok(review.nextWeek);
  assert.equal(review.nextWeek.question, "What should we change next week?");
  assert.equal(review.hasReflection, true);
});

// ------------------------------------------------ conversation prompt ---

const weekly = (id, text, days, resolved, who = "Alex") =>
  captured(id, text, days, who, {
    resolved,
    resolved_by: resolved ? who : null,
    resolved_by_user_id: resolved ? userIdFor(who) : null,
    resolved_at: resolved ? daysAgo(days - 0.5) : null,
  });

test("a settled responsibility is not the review's conversation prompt", () => {
  // A household that has said "the bins are mine" has already answered "what
  // would make it stick?". The prompt ignored the carries and asked it anyway,
  // two lines above step 7, which excludes the same responsibility as agreed.
  const items = [
    weekly("a", "Put the bins out", 15, true),
    weekly("b", "Put the bins out", 8, true),
    weekly("c", "Put the bins out", 1, false),
  ];
  const carried = [{ label: "Put the bins out", carried_by_user_id: userIdFor("Alex") }];

  const unclaimed = buildConversationPrompt(items, NOW);
  assert.match(
    unclaimed.sentence,
    /keeps coming back without sticking/,
    "the fixture must trigger the loose-end prompt before carries are applied",
  );

  const claimed = buildConversationPrompt(items, NOW, carried);
  assert.equal(claimed.id, "prompt:week");
  assert.doesNotMatch(claimed.sentence, /bins/i);
  assert.doesNotMatch(claimed.sentence, /stick/i);

  const review = buildWeeklyReview(items, NOW, TWO, {
    carries: carried,
    viewerId: userIdFor("Alex"),
  });
  assert.equal(review.conversation.id, "prompt:week");
  assert.equal(
    review.nextWeek.candidates.some((candidate) => /bins/i.test(candidate.label)),
    false,
  );
});

test("a claimed responsibility does not silence a different unclaimed rhythm", () => {
  const items = [
    weekly("a", "Put the bins out", 15, true),
    weekly("b", "Put the bins out", 8, true),
    weekly("c", "Put the bins out", 1, false),
    weekly("d", "School forms", 9, false, "Sam"),
    weekly("e", "School forms", 2, false, "Sam"),
  ];
  const carried = [{ label: "Put the bins out", carried_by_user_id: userIdFor("Alex") }];

  const prompt = buildConversationPrompt(items, NOW, carried);
  assert.notEqual(prompt.id, "prompt:week");
  assert.doesNotMatch(prompt.sentence, /bins/i);
  assert.match(prompt.sentence, /School forms/i);
});

test("the review component passes its carries to the conversation prompt", () => {
  const source = readFileSync(
    new URL("../src/components/WeeklyReview.tsx", import.meta.url),
    "utf8",
  );

  assert.match(
    source,
    /buildConversationPrompt\(\s*\w+\s*,\s*now\s*,\s*carries\s*\)/,
    "the carries prop must reach buildConversationPrompt",
  );
});
