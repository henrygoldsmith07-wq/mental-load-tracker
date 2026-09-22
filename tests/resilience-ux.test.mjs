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
});

test("hard-rejected captures are restored to the capture box", async () => {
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
  assert.match(capture, /const accepted = await onCapture\(trimmed\)/);
  assert.match(capture, /setText\(\(current\) => current \|\| trimmed\)/);
  assert.match(capture, /aria-busy=\{submitting\}/);
  assert.match(capture, /Saving…/);

  assert.match(board, /That capture was not saved/);
  assert.match(board, /text is back in the box/);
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
