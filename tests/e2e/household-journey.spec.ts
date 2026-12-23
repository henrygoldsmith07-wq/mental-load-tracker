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
  await createAccount(pageB, `partner-b-${suffix}@example.com`, "Partner B");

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

  // Finished rows are collapsed on the board — a household that reviews for a
  // year accumulates hundreds, and they push open work down the page. The
  // reveal makes them relevant, so the row is one click away behind the
  // toggle rather than immediately open. Asserting through that toggle proves
  // both: the memory ritual does not lose the record, and the count on the
  // toggle is honest about what it hides.
  const finishedToggle = pageA.getByRole("button", { name: /^Show \d+ finished rows?$/ });
  await expect(finishedToggle).toBeVisible({ timeout: 25_000 });
  await finishedToggle.click();
  await expect(pageA.getByRole("button", { name: /Marked done/ }).first()).toBeVisible({
    timeout: 25_000,
  });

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
  await createAccount(pageB, `same-name-partner-${suffix}@example.com`, "Alex");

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
  // Sign up expecting to be invited, before the invitation has arrived.
  await signUp(page, `invited-${suffix}@example.com`);
  // The account exists, so the household setup form is waiting. It must be
  // waiting on "join": Noticed supports one household per account, so a
  // household of their own would lock them out of the one they were invited
  // to — a one-way door must not open the wrong way round.
  await expect(
    page.getByRole("button", { name: "Join with invite" }),
  ).toHaveAttribute("aria-pressed", "true");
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
  await createAccount(pageB, `carrier-b-${suffix}@example.com`, "Partner");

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

test("a responsibility stays with whoever claimed it, and the partner cannot take it", async ({ browser }) => {
  const suffix = testSuffix();

  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();

  // The board's own traffic is the only place the household id is exposed, so
  // watch for it rather than reaching into application state.
  let householdId: string | null = null;
  pageA.on("request", (request) => {
    const match = /\/api\/households\/([A-Za-z0-9_-]+)\//.exec(request.url());
    if (match) householdId = match[1]!;
  });

  await createOwner(pageA, "Nimble");

  const inviteLink = await createInviteLink(pageA);
  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `resp-b-${suffix}@example.com`, "Partner");

  // Declared over the API on purpose. This test is about who may hold a
  // standing responsibility, and that question is settled by the endpoint, not
  // by which button happens to be on screen — so it is asserted at the boundary
  // where a third party could actually reach it.
  expect(householdId).toBeTruthy();

  const endpoint = `/api/households/${householdId}/responsibilities/${encodeURIComponent("Groceries")}/carrying`;

  // Issued from inside the page so the session cookie travels with it. A bare
  // APIRequestContext is not attached to the signed-in browser session, and an
  // endpoint that answers 401 to its own user is not what this test is about.
  const call = (page: typeof pageA, url: string, carrying: boolean | null, extra?: object) =>
    page.evaluate(
      async ({ target, value, additional }) => {
        const response =
          value === null
            ? await fetch(target)
            : await fetch(target, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ carrying: value, ...(additional ?? {}) }),
              });
        return { status: response.status, body: await response.text() };
      },
      { target: url, value: carrying, additional: extra ?? null },
    );

  const claimed = await call(pageA, endpoint, true);
  expect(claimed.status, claimed.body).toBe(200);
  // Every success response is wrapped in `data`, exactly as the client's own
  // `api()` helper unwraps it.
  const claimBody = (JSON.parse(claimed.body) as { data: { carried_by_user_id?: string } }).data;
  expect(claimBody.carried_by_user_id).toBeTruthy();

  // The partner sees it as a fact about the household.
  const seenByPartner = await call(pageB, `/api/households/${householdId}/responsibilities`, null);
  expect(seenByPartner.status).toBe(200);
  const carries = (JSON.parse(seenByPartner.body) as { data: Array<{ label: string; carried_by_user_id: string }> })
    .data;
  expect(carries).toHaveLength(1);
  expect(carries[0]!.label).toBe("Groceries");
  expect(carries[0]!.carried_by_user_id).toBe(claimBody.carried_by_user_id);

  // The partner cannot clear it, cannot re-assert it as theirs, and cannot
  // name the first person at all. This is the whole product guarantee, and it
  // has to hold at the boundary a third party could actually reach. The two
  // refusals are deliberately different: taking a responsibility OFF somebody
  // is forbidden (403), while claiming one that already exists is a conflict
  // (409) rather than a permission failure.
  expect((await call(pageB, endpoint, false)).status).toBe(403);
  expect((await call(pageB, endpoint, true)).status).toBe(409);
  // A request that tries to name somebody carries no field the endpoint knows,
  // so the carrier is always whoever is signed in — and the conflict stands.
  const withTarget = await call(pageB, endpoint, true, {
    carried_by_user_id: claimBody.carried_by_user_id,
  });
  expect(withTarget.status).toBe(409);

  const unchanged = (
    JSON.parse((await call(pageA, `/api/households/${householdId}/responsibilities`, null)).body) as {
      data: Array<{ carried_by_user_id: string }>;
    }
  ).data;
  expect(unchanged[0]!.carried_by_user_id).toBe(claimBody.carried_by_user_id);

  // The holder can always put it down themselves — a change of mind is not a
  // judgement and must not need a second correction.
  expect((await call(pageA, endpoint, false)).status).toBe(200);
  const afterRelease = (
    JSON.parse((await call(pageA, `/api/households/${householdId}/responsibilities`, null)).body) as {
      data: unknown[];
    }
  ).data;
  expect(afterRelease).toHaveLength(0);

  await contextA.close();
  await contextB.close();
});

test("the weekly review says what is still open, and offers a swap only when one is possible", async ({ page }) => {
  const suffix = testSuffix();
  await createOwner(page, "Reviewer");

  await capture(page, `Chase the school form ${suffix}`);
  await page.getByRole("button", { name: "Review this week" }).click();

  // One open thing, nobody on it: the load is stated plainly, with no ranking,
  // and in the singular. This read "1 thing is still open. None of them has
  // anyone on it yet." — a plural pronoun about a single thing, on the
  // sentence that opens step 2 of the review.
  await expect(page.getByText(/1 thing is still open\./)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/Nobody has said they are on it yet\./)).toBeVisible();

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
  // Finishing the review is remembered across a reload. Before this, a week you
  // had already worked through looked identical to one you had never started,
  // which made "Done with this week" decorative.
  await expect(page.getByTestId("review-finished")).toBeVisible({ timeout: 25_000 });
  await page.getByRole("button", { name: "Open it again" }).click();
  // One thing, one pronoun. This read "1 thing is still open. All of them have
  // someone on them right now." — the covered-board branch had the same plural
  // pronoun for a single thing that the uncovered branch did.
  await expect(page.getByText(/It has someone on it right now\./)).toBeVisible({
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
  await createAccount(pageB, `mistake-b-${suffix}@example.com`, "Partner");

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

  // A withdrawn capture is not open load: its row stops offering the done mark
  // and the carry control until it is put back.
  await expect(pageA.getByRole("button", { name: "Mark as done" })).toHaveCount(0);
  await expect(pageA.getByRole("button", { name: "I have got this" })).toHaveCount(0);

  // A retraction is a correction, not a verdict, so it is undoable by the same
  // person — and the row is still there to undo.
  await pageA.getByRole("button", { name: "Put this back" }).first().click();
  await expect(pageA.getByText("withdrawn")).not.toBeVisible({ timeout: 20_000 });
  await expect(pageA.getByRole("button", { name: "That wasn't right" }).first()).toBeVisible();
  await expect(pageA.getByRole("button", { name: "Mark as done" })).toBeVisible();
  await expect(pageA.getByRole("button", { name: "I have got this" })).toBeVisible();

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
