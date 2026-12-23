import type { Browser } from "@playwright/test";
import {
  capture,
  createAccount,
  createInviteLink,
  createOwner,
  expect,
  isolatedContext,
  test,
  testSuffix,
} from "./helpers";

/**
 * The invisible-work memory check belongs to THIS week, and "this week" comes
 * from the screen's one clock.
 *
 * Two things about it were wrong once the clock started ticking (every
 * fifteen seconds, and again whenever the tab is shown):
 *
 *  - The answer box was reset by an effect that depended on `actual` — a
 *    value that got a new identity on every clock tick and every poll that
 *    changed the board — and the effect put the box back to the saved value
 *    each time. A person typing their memory answer slowly had it erased
 *    mid-sentence.
 *  - The board computed which partner-finished rows were hidden behind the
 *    check with the real clock frozen in a memo keyed on the item list
 *    alone. Left open across Sunday midnight, the board kept hiding last
 *    week's rows behind a check that had already moved to the new week, and
 *    the notice still said the review below would show them.
 */

async function partnerFinishedItem(browser: Browser) {
  const suffix = testSuffix();
  const text = `School trip form needs signing ${suffix}`;
  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Partner A");
  const inviteLink = await createInviteLink(pageA);

  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `memory-partner-${suffix}@example.com`, "Partner B");

  await capture(pageA, text);
  await expect(pageB.getByText(text, { exact: true })).toBeVisible({ timeout: 25_000 });
  await pageB.getByRole("button", { name: "Mark as done" }).first().click();
  await expect(pageB.getByRole("button", { name: /Marked done/ }).first()).toBeVisible({
    timeout: 20_000,
  });

  return { contextA, contextB, pageA, pageB };
}

test("a half-written memory answer survives the screen clock ticking", async ({ browser }) => {
  const { contextA, contextB, pageA } = await partnerFinishedItem(browser);
  try {
    await pageA.reload();
    await pageA.getByRole("button", { name: "Review this week" }).click();

    const input = pageA.getByTestId("memory-guess");
    await expect(input).toBeVisible({ timeout: 25_000 });
    await input.fill("school trip form");

    // The clock reads again whenever the tab is shown, and every fifteen
    // seconds while it is open. Trigger that read: the new Date object alone
    // is enough to re-run anything that depended on the ticking value.
    await pageA.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await pageA.waitForTimeout(500);

    await expect(input).toHaveValue("school trip form");
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("a board left open into a new week releases last week's hidden rows", async ({ browser }) => {
  const { contextA, contextB, pageA } = await partnerFinishedItem(browser);
  try {
    await pageA.reload();
    await expect(
      pageA.getByText(/1 item is tucked behind this week's memory check/),
    ).toBeVisible({ timeout: 25_000 });

    // Sunday midnight passes with the tab still open: the screen clock moves
    // to a new week. There is nothing in the new week to recall, so the
    // previous week's row belongs back on the board, not hidden behind a
    // check that no longer asks about it.
    await pageA.clock.setFixedTime(new Date(Date.now() + 8 * 24 * 60 * 60 * 1000));
    await pageA.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await expect(pageA.getByText(/tucked behind this week's memory check/)).toHaveCount(0, {
      timeout: 25_000,
    });
    await expect(pageA.getByRole("button", { name: /^Show 1 finished row$/ })).toBeVisible({
      timeout: 25_000,
    });
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
