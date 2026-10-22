import { capture, createOwner, expect, test, testSuffix } from "./helpers";

/**
 * The board's search and filter bar.
 *
 * A filter can hide everything — "someone on it" on a board where nobody has
 * put themselves on anything, "done" on a board where nothing has been
 * finished. The empty result then has to explain itself and offer the way
 * back, because a person who has filtered their own board down to nothing
 * must never be told their board is empty.
 *
 * The way back also has to be named for what it does. It used to say "clear
 * the search", which is wrong half the time: most of these empty results come
 * from a filter, and a person who filtered by "someone on it" was never
 * searching for anything.
 */
test("a filter that hides everything offers the way back, and names it honestly", async ({ page }) => {
  await createOwner(page, "Reader");
  const text = `Bins need going out ${testSuffix()}`;
  await capture(page, text);

  // Nobody is on anything, so this filter matches nothing at all.
  await page.getByRole("button", { name: "Someone on it" }).click();
  await expect(page.getByText(/Nothing on the board matches that/)).toBeVisible();

  // The way back is named for what it does.
  await page.getByRole("button", { name: "Show everything" }).click();

  // And it works: the board is back, and it was never empty.
  await expect(page.getByText(text, { exact: true })).toBeVisible();
});
