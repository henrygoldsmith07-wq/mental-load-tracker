import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INVISIBLE_SHARE_THRESHOLD,
  KINDS,
  KIND_MIN_ITEMS,
  buildKindObservation,
  inferKind,
  invisibleLoadByPerson,
  isInvisibleKind,
  kindBreakdown,
  kindById,
} from "../src/lib/loadKinds.mjs";

const item = (text, noticedBy = "Ada", createdBy = null) => ({
  text,
  noticed_by: noticedBy,
  created_by: createdBy,
});

test("every kind has an id, a label and at least one cue", () => {
  assert.equal(KINDS.length, 4);
  for (const kind of KINDS) {
    assert.ok(kind.id && kind.label && kind.blurb);
    assert.ok(kind.patterns.length > 0);
  }
  assert.equal(kindById("anticipation").label, "Anticipation");
  assert.equal(kindById("nope"), null);
});

test("anticipation is recognised from forward-looking language", () => {
  for (const text of [
    "need to book the dentist",
    "remember to renew the parking permit",
    "swimming kit before Friday",
    "we're running low on nappies",
  ]) {
    assert.equal(inferKind(text)?.id, "anticipation", text);
  }
});

test("working it out is recognised from option-finding language", () => {
  for (const text of [
    "look into after-school clubs",
    "compare the quotes for the boiler",
    "find somewhere for the party",
  ]) {
    assert.equal(inferKind(text)?.id, "identification", text);
  }
});

test("deciding is recognised from choosing language", () => {
  for (const text of ["decide which dentist", "shall we confirm the booking", "pick a date"]) {
    assert.equal(inferKind(text)?.id, "decision", text);
  }
});

test("keeping track is recognised from checking language", () => {
  for (const text of [
    "chase the school form",
    "did he send the invoice",
    "make sure the bins went out",
    "still waiting on the doctor",
  ]) {
    assert.equal(inferKind(text)?.id, "monitoring", text);
  }
});

test("text matching nothing is left unclassified rather than forced", () => {
  assert.equal(inferKind("milk"), null);
  assert.equal(inferKind(""), null);
  assert.equal(inferKind(null), null);
  assert.equal(inferKind("   "), null);
});

test("a capture spanning two kinds resolves to the later stage", () => {
  // One cue each: anticipation ("before") and monitoring ("check"). Something
  // already being checked has travelled further than something only
  // anticipated, so calling it anticipation would understate it.
  assert.equal(inferKind("check the dentist appointment before Friday")?.id, "monitoring");
  // And where one kind simply has more cues, the count decides instead.
  assert.equal(inferKind("check whether we need to book the hall")?.id, "anticipation");
});

test("more cues for one kind beats stage order", () => {
  // Three anticipation cues against a single monitoring cue.
  const kind = inferKind("remember to book and renew before Friday, check");
  assert.equal(kind.id, "anticipation");
  assert.ok(kind.matches >= 3);
});

test("only anticipation and keeping track count as invisible", () => {
  assert.equal(isInvisibleKind("anticipation"), true);
  assert.equal(isInvisibleKind("monitoring"), true);
  assert.equal(isInvisibleKind("decision"), false);
  assert.equal(isInvisibleKind("identification"), false);
});

test("the breakdown withholds a verdict below the evidence floor", () => {
  const breakdown = kindBreakdown([item("need to book the dentist"), item("chase the form")]);
  assert.equal(breakdown.ready, false);
  assert.equal(breakdown.classified, 2);
  assert.equal(breakdown.needed, KIND_MIN_ITEMS - 2);
  // Counts are still returned — a count is a count.
  assert.equal(breakdown.kinds.find((k) => k.id === "monitoring").count, 1);
});

test("the breakdown counts unclassified captures separately from every kind", () => {
  const breakdown = kindBreakdown([item("milk"), item("bread"), item("chase the form")]);
  assert.equal(breakdown.unclassified, 2);
  assert.equal(breakdown.classified, 1);
  // Shares are of what was classified, never diluted by text we could not read.
  assert.equal(breakdown.kinds.find((k) => k.id === "monitoring").share, 1);
});

test("the breakdown splits each kind by who noticed it", () => {
  const items = [
    item("chase the form", "Ada", "user-ada"),
    item("check the bins", "Ada", "user-ada"),
    item("decide which dentist", "Bo", "user-bo"),
  ];
  const breakdown = kindBreakdown(items, { minItems: 2 });
  const monitoring = breakdown.kinds.find((k) => k.id === "monitoring");
  assert.deepEqual(monitoring.people, [
    { key: "user:user-ada", userId: "user-ada", name: "Ada", count: 2 },
  ]);
  assert.deepEqual(breakdown.kinds.find((k) => k.id === "decision").people, [
    { key: "user:user-bo", userId: "user-bo", name: "Bo", count: 1 },
  ]);
  assert.equal(breakdown.invisibleCount, 2);
  assert.ok(Math.abs(breakdown.invisibleShare - 2 / 3) < 1e-9);
});

test("stable user ids keep same-name people separate in a breakdown", () => {
  const items = [
    item("chase the form", "Ada", "user-ada-1"),
    item("track the parcel", "Ada", "user-ada-2"),
  ];
  const breakdown = kindBreakdown(items, { minItems: 1 });
  const people = breakdown.kinds.flatMap((kind) => kind.people);
  assert.equal(people.length, 2);
  assert.deepEqual(
    people.map((person) => person.key).sort(),
    ["user:user-ada-1", "user:user-ada-2"],
  );
});

test("captures without a user id stay distinguishable as legacy identities", () => {
  const breakdown = kindBreakdown([item("chase the form", "Ada")], { minItems: 1 });
  const person = breakdown.kinds.flatMap((kind) => kind.people)[0];
  assert.equal(person.userId, null);
  assert.equal(person.key, "legacy:Ada");
});

test("a missing name does not merge two people into one bucket", () => {
  const breakdown = kindBreakdown([item("chase the form", ""), item("check the bins", "Ada")], { minItems: 1 });
  const monitoring = breakdown.kinds.find((k) => k.id === "monitoring");
  assert.deepEqual(monitoring.people.map((p) => p.name).sort(), ["Ada", "Someone"]);
});

test("the breakdown is empty-safe", () => {
  const breakdown = kindBreakdown([]);
  assert.equal(breakdown.ready, false);
  assert.equal(breakdown.classified, 0);
  assert.equal(breakdown.invisibleShare, 0);
  assert.equal(breakdown.kinds.length, 4);
  assert.deepEqual(kindBreakdown(null).kinds.length, 4);
});

test("per-person split reports who is carrying the invisible kinds", () => {
  const items = [
    ...Array.from({ length: 5 }, () => item("chase the school form", "Ada")),
    ...Array.from({ length: 5 }, () => item("decide which dentist", "Bo")),
  ];
  const people = invisibleLoadByPerson(items);
  assert.equal(people[0].name, "Ada");
  assert.equal(people[0].invisibleShare, 1);
  assert.equal(people[0].enough, true);
  assert.equal(people[1].name, "Bo");
  assert.equal(people[1].invisibleShare, 0);
});

test("a person below the per-person floor is included but not described", () => {
  const items = [
    ...Array.from({ length: 5 }, () => item("chase the school form", "Ada")),
    item("decide which dentist", "Bo"),
  ];
  const bo = invisibleLoadByPerson(items).find((p) => p.name === "Bo");
  assert.equal(bo.enough, false);
  assert.equal(bo.total, 1);
});

test("an observation names the concentration without assigning anything", () => {
  const items = [
    ...Array.from({ length: 8 }, () => item("chase the school form", "Ada")),
    ...Array.from({ length: 6 }, () => item("decide which dentist", "Bo")),
  ];
  const observation = buildKindObservation(items);
  assert.equal(observation.id, "invisible-concentration");
  // Describes what Ada CAPTURED, not what Ada did. The previous wording
  // ("100% of what Ada noticed was..." paired with "seems to be doing most of
  // the remembering") turned a count of writes into a verdict about labour.
  assert.match(observation.observation, /100% of the things Ada captured/);
  assert.match(observation.observation, /For Bo it was 0%/);
  assert.match(observation.starter, /Had you both noticed/);

  // Never tells anyone to do anything.
  assert.doesNotMatch(observation.starter, /should do|must|take over/iu);
  // And never claims the remembering itself belongs to anyone.
  assert.doesNotMatch(
    `${observation.observation} ${observation.starter}`,
    /doing most of|is doing|responsible for|carries/iu,
  );
});

test("a household-wide observation stands in when nobody is the outlier", () => {
  // Both people are equally invisible-heavy, so no one is singled out.
  const items = [
    ...Array.from({ length: 5 }, () => item("chase the school form", "Ada")),
    ...Array.from({ length: 5 }, () => item("remember to book the dentist", "Bo")),
  ];
  const observation = buildKindObservation(items, { minPerPerson: 99 });
  assert.equal(observation.id, "invisible-majority");
  assert.match(observation.observation, /100% of this household's captures/);
});

test("a household that mostly decides is described as such, not as invisible", () => {
  const items = Array.from({ length: 10 }, (_, i) => item("decide which dentist", i % 2 ? "Ada" : "Bo"));
  const observation = buildKindObservation(items);
  assert.equal(observation.kind, "decision");
  assert.match(observation.observation, /deciding/i);
});

test("no observation is offered below the evidence floor", () => {
  assert.equal(buildKindObservation([item("chase the form")]), null);
  assert.equal(buildKindObservation([]), null);
});

test("no observation is offered when nothing could be classified", () => {
  const items = Array.from({ length: 20 }, () => item("milk"));
  assert.equal(buildKindObservation(items), null);
});

test("the invisible threshold is a real gate, not a formality", () => {
  // Exactly half invisible: below the threshold, so no invisible claim.
  const items = [
    ...Array.from({ length: 5 }, () => item("chase the school form", "Ada")),
    ...Array.from({ length: 5 }, () => item("decide which dentist", "Ada")),
  ];
  assert.ok(INVISIBLE_SHARE_THRESHOLD > 0.5);
  const observation = buildKindObservation(items);
  assert.notEqual(observation.kind, "invisible");
});


test("same-name household members stay separate by stable user id", () => {
  const breakdown = kindBreakdown([
    { ...item("chase the form", "Alex"), created_by: "user-a" },
    { ...item("check the bins", "Alex"), created_by: "user-b" },
  ], { minItems: 1 });

  const monitoring = breakdown.kinds.find((kind) => kind.id === "monitoring");
  assert.equal(monitoring.people.length, 2);
  assert.deepEqual(
    monitoring.people.map((person) => person.key).sort(),
    ["user:user-a", "user:user-b"],
  );
});

test("same-name members are not singled out in a misleading comparison", () => {
  const items = [
    ...Array.from({ length: 5 }, () => ({ ...item("chase the school form", "Alex"), created_by: "user-a" })),
    ...Array.from({ length: 5 }, () => ({ ...item("decide which dentist", "Alex"), created_by: "user-b" })),
  ];
  const observation = buildKindObservation(items);
  assert.notEqual(observation?.id, "invisible-concentration");
});
