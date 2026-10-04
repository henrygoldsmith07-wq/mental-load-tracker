import {
  capture,
  createAccount,
  createInviteLink,
  createOwner,
  expect,
  isolatedContext,
  signUp,
  test,
  testSuffix,
} from "./helpers";

/**
 * The core household journey: two partners share one board, the board keeps
 * both marks distinct (who noticed it, who marked it done) and never claims
 * who did the work unless the household says so explicitly.
 */
test("two partners coordinate one household while another stays blind to it", async ({ browser }) => {
  const suffix = testSuffix();
  const captureText = `School trip form needs signing Friday ${suffix}`;

  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Partner A");

  const inviteLink = await createInviteLink(pageA);

  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `partner-b-${suffix}@example.com`);
  await pageB.getByLabel("Your name").fill("Partner B");
  await pageB.getByRole("button", { name: "Join household" }).click();
  await expect(pageB.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });

  await capture(pageA, captureText);
  await expect(pageB.getByText(captureText, { exact: true })).toBeVisible({ timeout: 25_000 });

  // Two different marks, and neither claims who did the work: capturing means
  // "this exists", marking done means "this is dealt with". Who actually did
  // it is a separate, optional answer offered afterwards.
  const resolveButton = pageB.getByRole("button", { name: "Mark as done" }).first();
  await resolveButton.click();
  await expect(pageB.getByRole("button", { name: /Marked done/ }).first()).toBeVisible({
    timeout: 20_000,
  });

  // The attribution chips appear only once the item is done, one tap each,
  // and the row stays fully usable without touching them.
  const attribution = pageB.getByRole("group", { name: "Who actually did this?" });
  await expect(attribution).toBeVisible();
  await attribution.getByRole("button", { name: "Partner", exact: true }).click();
  await expect(
    attribution.getByRole("button", { name: "Partner", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  // Partner A sees the record and the memory check for what the partner
  // marked done this week — inside the review, which is deliberately
  // entered rather than open on the board.
  await pageA.reload();
  await pageA.getByRole("button", { name: "Review this week" }).click();
  await expect(pageA.getByTestId("invisible-work-memory")).toBeVisible({ timeout: 25_000 });
  await expect(
    pageA.getByText(/What do you think .* got done this week\? A few words/),
  ).toBeVisible();
  await pageA.getByTestId("memory-guess").fill(captureText);
  await pageA.getByTestId("reveal-memory").click();
  await expect(
    pageA.getByText("You remembered 1 of 1 of the things Partner B marked done."),
  ).toBeVisible();
  await expect(pageA.getByRole("button", { name: /Marked done/ }).first()).toBeVisible();

  // A third household sees none of it.
  const contextC = await isolatedContext(browser);
  const pageC = await contextC.newPage();
  await createOwner(pageC, "Outsider");
  await expect(pageC.getByText(captureText, { exact: true })).not.toBeVisible();

  await contextA.close();
  await contextB.close();
  await contextC.close();
});

test("same-name partners still count as different people", async ({ browser }) => {
  const suffix = testSuffix();
  const captureText = `Same-name identity probe ${suffix}`;

  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Alex");

  const inviteLink = await createInviteLink(pageA);

  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `same-name-partner-${suffix}@example.com`);
  await pageB.getByLabel("Your name").fill("Alex");
  await pageB.getByRole("button", { name: "Join household" }).click();
  await expect(pageB.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });

  await capture(pageA, captureText);
  await expect(pageB.getByText(captureText, { exact: true })).toBeVisible({ timeout: 25_000 });

  await pageB.getByRole("button", { name: "Mark as done" }).first().click();
  await expect(pageB.getByRole("button", { name: /Marked done/ }).first()).toBeVisible({
    timeout: 20_000,
  });

  // Even with one display name shared by both, the memory prompt names the
  // person who marked it done and the two accounts stay distinct. The memory
  // check lives inside the review, which is deliberately entered.
  await pageA.reload();
  await pageA.getByRole("button", { name: "Review this week" }).click();
  await expect(pageA.getByTestId("invisible-work-memory")).toBeVisible({ timeout: 25_000 });
  await expect(pageA.getByText(/Before we show what Alex marked done/)).toBeVisible();

  await contextA.close();
  await contextB.close();
});

test("a new household starts with an empty board that teaches the product", async ({ page }) => {
  await createOwner(page, "Fresh eyes");
  await expect(page.getByRole("heading", { name: "Capture" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Inbox", level: 2 })).toBeVisible();
  // The empty state explains what belongs here rather than just saying empty.
  await expect(
    page.getByText(/Empty board — add what you noticed this week/),
  ).toBeVisible();
});

test("invitation links refuse invalid tokens instead of joining anything", async ({ page }) => {
  const suffix = testSuffix();
  await page.goto("/");
  await signUp(page, `invited-${suffix}@example.com`);
  await expect(page.getByLabel("Your name")).toBeVisible();
  await page.getByRole("button", { name: "Join with invite" }).click();
  await page.getByLabel("Invitation link or token").fill("f".repeat(64));
  await page.getByLabel("Your name").fill("Ghost");
  await page.getByRole("button", { name: "Join household" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: /no longer valid/i }),
  ).toBeVisible();
});
