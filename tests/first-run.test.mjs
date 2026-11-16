import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative) => fs.readFile(path.join(root, relative), "utf8");

/**
 * Time to first value.
 *
 * A new person used to have to pass through two screens and three
 * submissions before they could capture anything: register, then name
 * yourself, then pick a colour, then create the household. The colour was
 * never really a choice — it was pre-selected — so what the flow really cost
 * was a screen and a round trip.
 *
 * The first run is now one form and one submission: the account, the name,
 * the colour and the household are all asked for together.
 */
test("the whole first run is one form", async () => {
  const auth = await source("src/components/AuthForm.tsx");

  // The account and the household are asked for on the same screen.
  assert.match(auth, /Your name/, "the name is asked for on the first screen");
  assert.match(auth, /Your color/, "the colour is asked for on the first screen");
  assert.match(auth, /household-intent/, "the household is chosen on the first screen");
  assert.match(auth, /Your household/, "the household is chosen on the first screen");
});

test("the first run asks for the household choice before the account exists", async () => {
  const auth = await source("src/components/AuthForm.tsx");

  // The three household paths are the same three the setup form had: start,
  // join, migrate. They moved up into the account form rather than being
  // invented, so none of them was lost.
  for (const value of ["start", "invite", "legacy"]) {
    assert.match(
      auth,
      new RegExp(`value="${value}"`),
      `the ${value} household path must still exist`,
    );
  }
});

test("the colour is pre-selected, so it never blocks the first capture", async () => {
  const auth = await source("src/components/AuthForm.tsx");

  assert.match(
    auth,
    /useState<string>\(IDENTITY_COLORS\[0\]\.hex\)/,
    "a colour must be chosen before the form can be submitted",
  );
  // The colour is a preference, not a condition: the button is disabled by
  // the account and the name alone.
  const canSubmit = auth.slice(auth.indexOf("const canSubmit"));
  assert.doesNotMatch(
    canSubmit.slice(0, canSubmit.indexOf(";")),
    /color/,
    "the colour must not be able to block the first capture",
  );
});

test("an account with no household is never given a household behind their back", async () => {
  const auth = await source("src/components/AuthForm.tsx");

  // Noticed supports one household per account, so a household of somebody's
  // own is a one-way door: it locks them out of the household they were
  // invited to. Somebody who signed up expecting an invitation must be able
  // to arrive before the invitation does.
  assert.match(
    auth,
    /phase: "deferred"/,
    "the flow must be able to stop between the account and the household",
  );
  assert.match(
    auth,
    /if \(!invitation\.trim\(\)\) \{/,
    "a missing invitation must defer rather than create a household",
  );
  assert.match(
    auth,
    /if \(!legacyCode\.trim\(\)\) \{/,
    "a missing migration code must defer rather than create a household",
  );
});

test("the deferred household setup opens on join, not on start", async () => {
  const [auth, page, onboarding] = await Promise.all([
    source("src/components/AuthForm.tsx"),
    source("src/app/page.tsx"),
    source("src/components/OnboardingForm.tsx"),
  ]);

  // The intent is carried across, so a person waiting for an invitation does
  // not land on a form whose default would close the door on them.
  assert.match(auth, /phase: "deferred", intent/);
  assert.match(page, /firstRun\.phase === "deferred" \|\| firstRun\.phase === "failed"/);
  assert.match(onboarding, /initialMode\?: Mode/);
  assert.match(onboarding, /initialMode \?\? "start"/);
});

test("the household setup form is still there for an account with no household", async () => {
  const [page, onboarding] = await Promise.all([
    source("src/app/page.tsx"),
    source("src/components/OnboardingForm.tsx"),
  ]);

  // Not deleted, only demoted: a signed-in person with no household still
  // needs a way to set one up, and the legacy migration path lives there.
  assert.match(page, /<OnboardingForm/);
  assert.match(onboarding, /Migrate an existing household code/);
  assert.match(onboarding, /Join with invite/);
});

test("the first run holds the screen steady between the account and the household", async () => {
  const [auth, page] = await Promise.all([
    source("src/components/AuthForm.tsx"),
    source("src/app/page.tsx"),
  ]);

  // The account and the household are two requests. The setup form must not
  // appear in the gap between them — that gap is the second screen.
  assert.match(auth, /onFirstRun\(\{ phase: "working" \}\)/);
  assert.match(page, /Setting up your household…/);
  assert.match(page, /const settingUp = firstRun\.phase === "working"/);
  assert.match(page, /if \(settingUp\) \{/);
});

test("the household setup does not wait for the session to catch up", async () => {
  const page = await source("src/app/page.tsx");

  // The account was created a moment ago, so the session is still on its way.
  // If the setup form sat behind a "signed in?" check, a person waiting for
  // an invitation would be bounced straight back to the account form and
  // would have to ask for their account a second time.
  assert.match(
    page,
    /const needsHousehold =\s*firstRun\.phase === "deferred" \|\| firstRun\.phase === "failed"/,
  );
  const chain = page.slice(page.indexOf(") : needsHousehold ? ("));
  const accountFormAt = chain.indexOf("<AuthForm");
  assert.ok(accountFormAt > 0, "the account form is still on the page");
  assert.match(
    chain.slice(0, accountFormAt),
    /<OnboardingForm/,
    "the household setup form must come before the account form",
  );
});

test("a failed household setup is said out loud, and can be tried again", async () => {
  const [auth, page] = await Promise.all([
    source("src/components/AuthForm.tsx"),
    source("src/app/page.tsx"),
  ]);

  assert.match(auth, /phase: "failed"/);
  assert.match(page, /firstRun\.phase === "failed"/);
  assert.match(page, /role="alert"/);
});
