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

test("a thing can be taken on by one person and put back down, and never by the other", async ({ browser }) => {
  const suffix = testSuffix();
  const text = `Sort the recycling rota ${suffix}`;

  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Carrier");

  const inviteLink = await createInviteLink(pageA);
  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `carrier-b-${suffix}@example.com`);
  await pageB.getByLabel("Your name").fill("Partner");
  await pageB.getByRole("button", { name: "Join household" }).click();
  await expect(pageB.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });

  await capture(pageA, text);

  // The carry control is offered on the OPEN item, one tap, and the row says
  // plainly that only this person can claim it.
  const ownCarry = pageA.getByRole("button", { name: "I have got this" }).first();
  await expect(ownCarry).toBeVisible({ timeout: 20_000 });
  await expect(pageA.getByText("only you can say this").first()).toBeVisible();

  await ownCarry.click();
  await expect(pageA.getByRole("button", { name: "You have this" }).first()).toBeVisible({
    timeout: 20_000,
  });

  // The partner sees who has it as a plain fact, and is offered NO control to
  // change it — there is no operation anywhere that can put it on someone else.
  await pageB.reload();
  await expect(pageB.getByText("Carrier is carrying this")).toBeVisible({ timeout: 25_000 });
  await expect(pageB.getByRole("button", { name: "I have got this" })).toHaveCount(0);

  // Putting it back down is one more tap, and the partner sees it released.
  await pageA.reload();
  await pageA.getByRole("button", { name: "You have this" }).first().click();
  await expect(pageA.getByRole("button", { name: "I have got this" }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(pageB.getByText("Carrier is carrying this")).not.toBeVisible();

  await contextA.close();
  await contextB.close();
});

test("the weekly review says what is still open, and offers a swap only when one is possible", async ({ page }) => {
  const suffix = testSuffix();
  await createOwner(page, "Reviewer");

  await capture(page, `Chase the school form ${suffix}`);
  await page.getByRole("button", { name: "Review this week" }).click();

  // One open thing, nobody on it: the load is stated plainly, with no ranking.
  await expect(page.getByText(/1 thing is still open\./)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/None of them has anyone on it yet\./)).toBeVisible();

  // A solo household is never prompted to hand work to nobody.
  await expect(
    page.getByText(/Is this one worth taking between you\?/),
  ).toHaveCount(0);

  // And the control states its own limit rather than implying an assignment.
  await expect(
    page.getByText(/Anyone can put their name against something on the board/),
  ).toBeVisible();

  // Taking it on is reflected in the same sentence, as coverage.
  await page.getByRole("button", { name: "Done with this week" }).click();
  await page.getByRole("button", { name: "I have got this" }).first().click();
  await expect(page.getByRole("button", { name: "You have this" }).first()).toBeVisible({
    timeout: 20_000,
  });

  await page.reload();
  await page.getByRole("button", { name: "Review this week" }).click();
  await expect(page.getByText(/All of them have someone on them right now\./)).toBeVisible({
    timeout: 25_000,
  });
});

test("a capture can be withdrawn, restored, and is never offered on someone else's", async ({ browser }) => {
  const suffix = testSuffix();
  const text = `Take the parcel round ${suffix}`;

  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Mistaker");

  const inviteLink = await createInviteLink(pageA);
  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `mistake-b-${suffix}@example.com`);
  await pageB.getByLabel("Your name").fill("Partner");
  await pageB.getByRole("button", { name: "Join household" }).click();
  await expect(pageB.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });

  await capture(pageA, text);

  // The partner can see it and has no way to withdraw it: the control is
  // offered only on your own capture, and the server refuses regardless.
  await pageB.reload();
  await expect(pageB.getByText(text, { exact: true })).toBeVisible({ timeout: 25_000 });
  await expect(pageB.getByRole("button", { name: "That wasn't right" })).toHaveCount(0);

  // Withdrawing keeps the row but removes it from the honest count of what is
  // open — otherwise a mistaken capture would inflate the household's load for
  // ever. The count lives in the review, so this checks it there.
  await pageA.reload();
  await pageA.getByRole("button", { name: "Review this week" }).click();
  await expect(pageA.getByText(/1 thing is still open\./)).toBeVisible({ timeout: 25_000 });
  await pageA.getByRole("button", { name: "Done with this week" }).click();
  await pageA.getByRole("button", { name: "That wasn't right" }).first().click();
  await expect(pageA.getByText("withdrawn")).toBeVisible({ timeout: 20_000 });

  // A retraction is a correction, not a verdict, so it is undoable by the same
  // person — and the row is still there to undo.
  await pageA.getByRole("button", { name: "Put this back" }).first().click();
  await expect(pageA.getByText("withdrawn")).not.toBeVisible({ timeout: 20_000 });
  await expect(pageA.getByRole("button", { name: "That wasn't right" }).first()).toBeVisible();

  // Once marked done it is part of the record and the control is gone: a closed
  // item is the review's memory of work that happened.
  await pageA.getByRole("button", { name: "Mark as done" }).first().click();
  await expect(
    pageA.getByRole("button", { name: "That wasn't right" }),
  ).toHaveCount(0);

  await contextA.close();
  await contextB.close();
});

test("several things listed in one go become several captures", async ({ page }) => {
  const suffix = testSuffix();
  await createOwner(page, "Lister");

  // The behaviour this replaces: the whole list was stored as one row and
  // rendered as "bins out school form milk", silently losing two of the three.
  // Newlines are only reachable because the field is a textarea; an `<input>`
  // cannot hold one, which is why this was unreachable before.
  const box = page.getByLabel("Add what you noticed this week");
  await box.fill(`Take the bins out ${suffix}\nSign the school form\nBuy more washing tablets`);
  await page.getByRole("button", { name: "Log it" }).click();

  await expect(page.getByText(`Take the bins out ${suffix}`, { exact: true })).toBeVisible({
    timeout: 25_000,
  });
  await expect(page.getByText("Sign the school form", { exact: true })).toBeVisible();
  await expect(page.getByText("Buy more washing tablets", { exact: true })).toBeVisible();

  // Three separate rows, not one collapsed line.
  await page.getByRole("button", { name: "Review this week" }).click();
  await expect(page.getByText(/3 things are still open\./)).toBeVisible({ timeout: 25_000 });
});
