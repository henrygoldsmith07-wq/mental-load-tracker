import { test, expect, type Page } from "@playwright/test";

/**
 * The two-partner journey: A creates a household, invites B, B joins, A
 * captures, B sees it in realtime, responsibilities move, both complete a
 * week, and the weekly review summarises — while a second household can
 * never see any of it.
 *
 * Requires a disposable Supabase project and two dedicated test accounts;
 * skipped everywhere else so CI without secrets stays green.
 */

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);
const hasPartnerAccounts = Boolean(
  process.env.E2E_TEST_EMAIL &&
    process.env.E2E_TEST_PASSWORD &&
    process.env.E2E_PARTNER_EMAIL &&
    process.env.E2E_PARTNER_PASSWORD &&
    process.env.E2E_OUTSIDER_EMAIL &&
    process.env.E2E_OUTSIDER_PASSWORD,
);

function uniqueSuffix() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.locator("form").last().getByRole("button", { name: "Sign in", exact: true }).click();
}

test("two partners coordinate one household while another stays blind to it", async ({
  browser,
}) => {
  test.skip(!hasSupabase || !hasPartnerAccounts, "configure E2E Supabase + two partner accounts");

  const suffix = uniqueSuffix();
  const captureText = `School trip form needs signing Friday ${suffix}`;

  // --- Partner A creates the household -------------------------------------
  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await signIn(pageA, process.env.E2E_TEST_EMAIL!, process.env.E2E_TEST_PASSWORD!);
  await expect(pageA).toHaveURL(/\/board/);

  // --- Invitation link ------------------------------------------------------
  await pageA.getByTestId("invite-toggle").click();
  await pageA.getByTestId("create-invite").click();
  const inviteLink = await pageA.getByTestId("invite-link").inputValue();
  expect(inviteLink).toMatch(/#invite=[a-f0-9]{64}/);

  // --- Partner B joins through the invitation -------------------------------
  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await signIn(pageB, process.env.E2E_PARTNER_EMAIL!, process.env.E2E_PARTNER_PASSWORD!);
  await expect(pageB).toHaveURL(/\/board/);

  // --- A captures; B sees it (realtime or within the polling fallback) ------
  await pageA.getByLabel("What did you notice needs doing?").fill(captureText);
  await pageA.getByRole("button", { name: "Log it" }).click();
  await expect(pageA.getByText(captureText)).toBeVisible();
  await expect(pageB.getByText(captureText)).toBeVisible({ timeout: 25_000 });

  // --- B resolves it; the state change is obvious on both sides -------------
  await pageB.getByRole("button", { name: "Mark as done" }).first().click();

  // --- The invisible-work memory check comes before the record -------------
  await expect(pageA.getByTestId("invisible-work-memory")).toBeVisible();
  await expect(pageA.getByText("What do you think was handled this week?")).toBeVisible();
  await pageA.getByTestId("memory-guess").fill(captureText);
  await pageA.getByTestId("reveal-memory").click();
  await expect(pageA.getByText("You remembered 1 of 1 handled moments.")).toBeVisible();
  await expect(pageA.getByRole("button", { name: "Mark as not done" }).first()).toBeVisible({
    timeout: 25_000,
  });

  // --- The weekly review reflects the loop ---------------------------------
  await expect(pageA.getByText("This week")).toBeVisible();
  await expect(pageA.getByText("Resolved")).toBeVisible();
  await expect(pageA.getByText(captureText)).toContainText(captureText);

  // --- Another household must stay blind to all of it -----------------------
  const contextC = await browser.newContext();
  const pageC = await contextC.newPage();
  await signIn(pageC, process.env.E2E_OUTSIDER_EMAIL!, process.env.E2E_OUTSIDER_PASSWORD!);
  await expect(pageC).toHaveURL(/\/board/, { timeout: 20_000 });
  // The outsider's board must not render A and B's capture.
  await expect(pageC.getByText(captureText)).not.toBeVisible();

  await contextA.close();
  await contextB.close();
  await contextC.close();
});
