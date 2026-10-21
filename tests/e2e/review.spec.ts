import { capture, createOwner, expect, test, testSuffix } from "./helpers";

/**
 * The weekly review is the product.
 *
 * Two things about it were quietly broken, and both of them are the kind of
 * thing a person only notices when they are the person using it:
 *
 *  - On a clear board the review stands down, and it stood down with a
 *    paragraph and no way to act on it. The paragraph asks the reader to
 *    capture something; the way to do that was at the top of the page.
 *  - Opening and finishing the review each replace the button that was
 *    pressed with the other half of the review, so the focused element is
 *    removed from the page. A browser then drops the focus to the top of the
 *    document: a keyboard user is sent back to the top of the board, and a
 *    screen-reader user is told nothing at all.
 */
test("a clear board offers a way into the capture box, not only a paragraph", async ({ page }) => {
  await createOwner(page, "Fresh eyes");

  // The review stands down, and says why.
  await expect(page.getByText(/The review takes shape as the week does/)).toBeVisible();

  // And it is not a dead end: one control puts the caret in the box.
  await page.getByTestId("review-capture-prompt").click();
  await expect(page.getByLabel("Add what you noticed this week")).toBeFocused();
});

test("opening the review puts the reader inside it, and says what it is", async ({ page }) => {
  await createOwner(page, "Reader");
  await capture(page, `Bins need going out ${testSuffix()}`);

  await page.getByRole("button", { name: "Review this week" }).click();

  // The place in the page is kept: the focus is in the review, not back at
  // the top of the board.
  await expect(page.getByRole("heading", { name: "Weekly review" })).toBeFocused();

  // And what happened is said, not only drawn.
  await expect(page.getByTestId("board-announcer")).toHaveText(/Week of .*last step asks/i, {
    timeout: 20_000,
  });
});

test("finishing the review puts the reader back where they can start again", async ({ page }) => {
  await createOwner(page, "Reader");
  await capture(page, `Bins need going out ${testSuffix()}`);

  await page.getByRole("button", { name: "Review this week" }).click();
  await expect(page.getByRole("heading", { name: "Weekly review" })).toBeFocused();

  await page.getByRole("button", { name: "Done with this week" }).click();

  // The review is done, and the control that ends it is gone, so the place
  // to go is the control that remains.
  await expect(page.getByRole("button", { name: "Open it again" })).toBeFocused();
  await expect(page.getByTestId("board-announcer")).toHaveText(/Review finished/i, {
    timeout: 20_000,
  });
});
