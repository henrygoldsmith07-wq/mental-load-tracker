import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isRetryableWriteError } from "../src/lib/connection.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function source(relativePath) {
  return fs.readFile(path.join(appRoot, relativePath), "utf8");
}

test("HTTP throttling and server failures keep captures queued", () => {
  assert.equal(isRetryableWriteError("Too many requests", 429), true);
  assert.equal(isRetryableWriteError("Service unavailable", 503), true);
  assert.equal(isRetryableWriteError("Request timeout", 408), true);
  assert.equal(isRetryableWriteError("Too early", 425), true);
  assert.equal(isRetryableWriteError("Invalid capture", 400), false);
  assert.equal(isRetryableWriteError("Forbidden", 403), false);
  assert.equal(isRetryableWriteError("Failed to authorize", 403), false);
  assert.equal(isRetryableWriteError("Failed to validate", 400), false);

  // A fetch rejection has NO status and its message varies by browser. All of
  // these must stay queued; an unknown error is not evidence of a bad capture.
  assert.equal(isRetryableWriteError("Load failed", undefined), true);
  assert.equal(isRetryableWriteError("Connection reset", undefined), true);
  assert.equal(isRetryableWriteError("TypeError", undefined), true);
  assert.equal(isRetryableWriteError("The text is invalid", undefined), false);
});

test("hard-rejected captures are shown to the user, not silently dropped", async () => {
  const [items, capture, board] = await Promise.all([
    source("src/lib/items.ts"),
    source("src/components/CaptureBar.tsx"),
    source("src/components/Board.tsx"),
  ]);

  assert.match(items, /return false/);
  assert.match(items, /return true/);
  assert.match(items, /setCaptureError\(typed\.message\)/);
  assert.match(items, /isRetryableWriteError\(typed\.message, typed\.status\)/);

  assert.match(capture, /Promise<boolean>/);
  assert.match(capture, /aria-busy=\{submitting\}/);
  assert.match(capture, /Saving…/);

  // A rejected capture used to be merged back into the box with
  // `current || trimmed`, which silently discarded it whenever the user had
  // typed anything while the request was in flight — while the board banner
  // still promised "its text is back in the box". The text is now shown
  // explicitly, so the banner can be honest about what actually happened.
  assert.match(capture, /setRejected\(trimmed\)/);
  assert.doesNotMatch(capture, /setText\(\(current\) => current \|\| trimmed\)/);
  assert.match(capture, /This didn&apos;t save: \{rejected\}/);

  assert.match(board, /That capture was not saved/);
  // Must NOT claim the text was returned to the box when it may not have been.
  assert.doesNotMatch(board, /text is back in the box/);

  // A capture rejected while flushing the OFFLINE queue has no CaptureBar to
  // hold it, so the hook keeps the words and the board prints them.
  assert.match(items, /setRejectedText\(entry\.text\)/);
  assert.match(items, /rejectedText/);
  assert.match(board, /\{rejectedText\}/);

  // A confirmed nonce hides the optimistic row, so the authoritative row from
  // the POST must be on screen before the nonce is set — otherwise the capture
  // blinks out until the follow-up GET. Both write paths do this.
  assert.equal(
    (items.match(/const created = await api<Item>/g) ?? []).length,
    2,
    "direct capture and queued flush both show the confirmed row first",
  );
  // A capture made while a flush is in flight must not POST its own nonce:
  // the flush loop already owns the queue and will send it once.
  assert.match(items, /if \(flushingRef\.current\) \{[\s\S]{0,600}return true;/);
});

test("several things listed at once become several captures", async () => {
  const [capture, memory] = await Promise.all([
    source("src/components/CaptureBar.tsx"),
    source("src/lib/memory.ts"),
  ]);

  // Capture now splits pasted lists the same way the recall ritual always
  // did. Previously a pasted "bins out / school form / milk" was stored as one
  // row and CSS collapsed it into "bins out school form milk", silently
  // losing two of the three things someone had just noticed.
  assert.match(capture, /splitCapturedEntries\(trimmed\)/);
  assert.match(memory, /export function splitCapturedEntries/);
  // One rule, one definition: capture must not re-spell the separators.
  assert.equal(
    (capture.match(/split\(\[?\\n/g) ?? []).length,
    0,
    "CaptureBar must not define its own separator rule",
  );
});

test("manual household joining accepts a full invite URL", async () => {
  const onboarding = await source("src/components/OnboardingForm.tsx");

  assert.match(onboarding, /export function invitationTokenFromInput/);
  assert.match(onboarding, /Invitation link or token/);
  assert.match(onboarding, /maxLength=\{2048\}/);
  assert.match(onboarding, /full Noticed invitation link or just its token/);
  assert.doesNotMatch(onboarding, /maxLength=\{64\}/);
});

test("auth transitions never fail as a blank screen", async () => {
  const [home, boardPage] = await Promise.all([
    source("src/app/page.tsx"),
    source("src/app/board/page.tsx"),
  ]);

  assert.match(home, /Loading Noticed…/);
  assert.match(home, /Opening your household…/);
  assert.match(home, /role="status"/);
  assert.match(boardPage, /Opening your household…/);
  assert.match(boardPage, /role="status"/);
});

test("failed sign-out stays on the board and can be retried", async () => {
  const [boardPage, board, householdBar] = await Promise.all([
    source("src/app/board/page.tsx"),
    source("src/components/Board.tsx"),
    source("src/components/HouseholdBar.tsx"),
  ]);

  assert.match(boardPage, /if \(result\.error\)/);
  assert.match(boardPage, /Could not sign out/);
  assert.match(boardPage, /setSigningOut\(false\)/);
  assert.match(boardPage, /router\.replace\("\/"\)/);

  assert.match(board, /signOutError/);
  assert.match(board, /role="alert"/);
  assert.match(householdBar, /disabled=\{signingOut\}/);
  assert.match(householdBar, /aria-busy=\{signingOut\}/);
  assert.match(householdBar, /Signing out…/);
});


test("weekly check-ins are isolated by household and signed-in user", async () => {
  const pulse = await import("../src/lib/reviewPulse.mjs");
  const values = new Map();
  const storage = {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
    removeItem(key) {
      values.delete(key);
    },
  };

  const firstKey = pulse.reviewPulseStorageKey("household-a", "user-a");
  const secondKey = pulse.reviewPulseStorageKey("household-a", "user-b");
  const otherHouseholdKey = pulse.reviewPulseStorageKey("household-b", "user-a");
  assert.notEqual(firstKey, secondKey);
  assert.notEqual(firstKey, otherHouseholdKey);

  const now = new Date("2026-09-20T12:00:00Z");
  pulse.recordReviewOpened(storage, now, firstKey);
  pulse.submitCheckIn(
    storage,
    { clarity: 3, followThrough: 2 },
    now,
    firstKey,
  );

  assert.equal(pulse.readPulseRecords(storage, firstKey).length, 1);
  assert.deepEqual(pulse.readPulseRecords(storage, secondKey), []);
  assert.deepEqual(pulse.readPulseRecords(storage, otherHouseholdKey), []);
});


test("the board warns when unsynced captures are not reload-safe", async () => {
  const [items, board] = await Promise.all([
    source("src/lib/items.ts"),
    source("src/components/Board.tsx"),
  ]);

  assert.match(items, /durabilityLimited/);
  assert.match(items, /setDurabilityLimited/);
  assert.match(board, /could not store the full waiting queue/);
  assert.match(board, /reloading could lose unsynced captures/);
});


test("session and membership transport failures stay retryable instead of changing identity", async () => {
  const [auth, membership, home, boardPage] = await Promise.all([
    source("src/lib/auth.ts"),
    source("src/lib/membership.ts"),
    source("src/app/page.tsx"),
    source("src/app/board/page.tsx"),
  ]);

  assert.match(auth, /Preserve the last verified session/);
  assert.match(auth, /error: string \| null/);
  assert.match(auth, /refresh: \(\) => Promise<void>/);
  assert.doesNotMatch(auth, /\.catch\(\(\) => \{ if \(mounted\) setSession\(null\)/);

  assert.match(membership, /transient polling failure must not erase a membership/);
  assert.match(membership, /if \(!enabled\)/);
  assert.match(membership, /setMembership\(null\)/);
  assert.match(home, /useCurrentMembership\(null, Boolean\(session\)\)/);
  assert.match(boardPage, /useCurrentMembership\(preferredHouseholdId, Boolean\(session\)\)/);
  assert.match(home, /could not verify your session right now/);
  assert.match(boardPage, /could not verify your session right now/);
});

test("client API calls have a bounded timeout", async () => {
  const api = await source("src/lib/api.ts");

  assert.match(api, /API_TIMEOUT_MS = 15_000/);
  assert.match(api, /new AbortController\(\)/);
  assert.match(api, /controller\.abort\(\)/);
  assert.match(api, /Request timed out/);
  assert.match(api, /clearTimeout\(timeout\)/);
});


test("membership 401s revalidate auth once without looping through outages", async () => {
  const [membership, home, boardPage] = await Promise.all([
    source("src/lib/membership.ts"),
    source("src/app/page.tsx"),
    source("src/app/board/page.tsx"),
  ]);

  assert.match(membership, /errorStatus/);
  assert.match(membership, /setErrorStatus\(typed\.status \?\? null\)/);
  assert.match(home, /membershipErrorStatus === 401/);
  assert.match(boardPage, /membershipErrorStatus === 401/);
  assert.match(home, /&&\s*!authError/);
  assert.match(boardPage, /&& !authError/);
  assert.match(home, /void refreshAuth\(\)/);
  assert.match(boardPage, /void refreshAuth\(\)/);
});

test("signed-out membership state is cleared before another account can reuse the hook", async () => {
  const membership = await source("src/lib/membership.ts");

  const disabledBranch = membership.slice(
    membership.indexOf("if (!enabled)"),
    membership.indexOf("void refresh();"),
  );
  assert.match(disabledBranch, /setMembership\(null\)/);
  assert.match(disabledBranch, /setError\(null\)/);
  assert.match(disabledBranch, /setErrorStatus\(null\)/);
});


test("stale auth and membership responses cannot overwrite newer identity state", async () => {
  const [auth, membership] = await Promise.all([
    source("src/lib/auth.ts"),
    source("src/lib/membership.ts"),
  ]);

  for (const hook of [auth, membership]) {
    assert.match(hook, /requestGeneration/);
    assert.match(hook, /generation !== requestGeneration\.current/);
    assert.match(hook, /generation === requestGeneration\.current/);
  }

  assert.match(auth, /requestGeneration\.current \+= 1;\s*setSession\(null\)/);
  assert.match(membership, /requestGeneration\.current \+= 1;[\s\S]*setMembership\(null\)/);
});


test("blocked browser storage cannot crash capture or review hydration", async () => {
  const [items, pulse] = await Promise.all([
    source("src/lib/items.ts"),
    source("src/components/ReviewPulse.tsx"),
  ]);

  assert.match(items, /function browserStorage\(\)/);
  assert.match(items, /return window\.localStorage/);
  assert.match(items, /catch \{\s*return null;/);
  assert.match(items, /const storage = browserStorage\(\)/);
  assert.match(pulse, /const storage = window\.localStorage/);
  assert.match(pulse, /optional pulse stays hidden/);
  assert.match(pulse, /setDismissed\(true\)/);
});


test("invitation actions are single-flight and recover cleanly from UI failures", async () => {
  const invite = await source("src/components/InvitePanel.tsx");

  assert.match(invite, /if \(loading\) return/);
  assert.match(invite, /aria-busy=\{loading\}/);
  assert.match(invite, /revokingId/);
  assert.match(invite, /if \(revokingId\) return/);
  assert.match(invite, /disabled=\{revokingId !== null\}/);
  assert.match(invite, /Revoking…/);

  assert.match(invite, /setInvitations\(result\.data\);\s*setError\(null\)/);
  assert.match(invite, /Could not copy the invitation link/);
  assert.match(invite, /Could not copy the invitation email/);
});
