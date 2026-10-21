import { capture, createOwner, expect, test, testSuffix } from "./helpers";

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
