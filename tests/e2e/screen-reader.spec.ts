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
 * The board's answers, spoken.
 *
 * Every other change on this screen is drawn: a row appears, a row changes.
 * For a screen-reader user that is the same as nothing happening. These are
 * the two answers that have to be heard — did my capture go in, and did
 * marking that as done take?
 */
test("a capture is announced, not only drawn", async ({ page }) => {
  await createOwner(page, "Announcer");

  const announcer = page.getByTestId("board-announcer");
  const text = `School form needs signing ${testSuffix()}`;

  await page.getByLabel("Add what you noticed this week").fill(text);
  await page.getByRole("button", { name: "Log it" }).click();

  await expect(announcer).toHaveText(`Captured: ${text}`, { timeout: 20_000 });
});

test("marking a capture done is announced, not only drawn", async ({ page }) => {
  await createOwner(page, "Announcer");
  const text = `Bins need going out ${testSuffix()}`;

  await capture(page, text);
  await page.getByRole("button", { name: "Mark as done" }).first().click();

  const announcer = page.getByTestId("board-announcer");
  await expect(announcer).toHaveText(`Marked done: ${text}`, { timeout: 20_000 });
});

test("reopening a capture is announced too", async ({ page }) => {
  await createOwner(page, "Announcer");
  const text = `Bins need going out ${testSuffix()}`;

  await capture(page, text);
  await page.getByRole("button", { name: "Mark as done" }).first().click();
  await expect(page.getByRole("button", { name: /Marked done/ }).first()).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("button", { name: /Marked done/ }).first().click();

  const announcer = page.getByTestId("board-announcer");
  await expect(announcer).toHaveText(`Marked as not done: ${text}`, { timeout: 20_000 });
});

test("several things captured at once are announced as several things", async ({ page }) => {
  await createOwner(page, "Announcer");
  const suffix = testSuffix();

  await page
    .getByLabel("Add what you noticed this week")
    .fill(`Milk ${suffix}\nBins ${suffix}`);
  await page.getByRole("button", { name: "Log it" }).click();

  const announcer = page.getByTestId("board-announcer");
  await expect(announcer).toHaveText("Captured 2 things", { timeout: 20_000 });
});

/**
 * A board is shared, and the whole point of it is the other person. Their
 * captures used to reach the screen by drawing a row and nothing else, so a
 * screen-reader user learned that their partner had noticed something only by
 * going looking for it.
 */
test("a partner's capture is announced, not only drawn", async ({ browser }) => {
  const suffix = testSuffix();
  const text = `The bins were out ${suffix}`;

  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Partner A");

  const inviteLink = await createInviteLink(pageA);

  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `partner-b-${suffix}@example.com`, "Partner B");

  await capture(pageB, text);

  // The other board is told, in words, when the poll brings the new row.
  await expect(pageA.getByTestId("board-announcer")).toHaveText(
    `Partner B noticed: ${text}`,
    { timeout: 25_000 },
  );
});

test("a capture of your own is announced once, not again when the server confirms it", async ({
  page,
}) => {
  await createOwner(page, "Announcer");
  const text = `Milk ${testSuffix()}`;

  let polls = 0;
  page.on("request", (request) => {
    if (request.url().includes("/items") && request.method() === "GET") polls += 1;
  });

  // Record every word the board says, not only the one it is saying now.
  await page.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { __spoken: string[] }).__spoken = said;
    const region = document.querySelector('[data-testid="board-announcer"]');
    if (!region) return;
    new MutationObserver(() => {
      const text = region.textContent ?? "";
      if (text && said[said.length - 1] !== text) said.push(text);
    }).observe(region, { childList: true, characterData: true, subtree: true });
  });

  await capture(page, text);
  await expect(page.getByTestId("board-announcer")).toHaveText(`Captured: ${text}`, {
    timeout: 20_000,
  });

  // The board polls, and the confirmed row comes back. That is the moment a
  // second announcement would arrive, if the board could not tell its own
  // rows from the other person's.
  const before = polls;
  await expect.poll(() => polls, { timeout: 30_000 }).toBeGreaterThan(before);

  const spoken = await page.evaluate(
    () => (window as unknown as { __spoken: string[] }).__spoken,
  );
  expect(spoken).toEqual([`Captured: ${text}`]);
});
