import { createOwner, expect, test } from "./helpers";

/**
 * Time to first value.
 *
 * The first run used to be two screens: register, then set up the household.
 * Between them was a round trip in which nothing had been captured and
 * nothing could be. The first run is now one form and one submission, and
 * this is the evidence that it is one and not two.
 */
test("a new household captures something in one form and one submission", async ({ page }) => {
  const suffix = Date.now().toString(36);

  await page.goto("/");

  // Everything is asked for on this one screen.
  await page
    .getByRole("group", { name: "Choose sign in or create account" })
    .getByRole("button", { name: "Create account" })
    .click();
  await page.getByRole("button", { name: "Who ends up doing it" }).click();
  await expect(page.getByLabel("Your name")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Start a household/ })).toBeVisible();

  await page.getByLabel("Your name").fill("First Run");
  await page.getByLabel("Email").fill(`first-run-${suffix}@example.com`);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");

  // One submission, and the board is there with its capture box.
  await page.getByTestId("auth-submit").click();
  await expect(page.getByLabel("Add what you noticed this week")).toBeVisible({
    timeout: 20_000,
  });

  // And the capture box is the first thing: the value, not a tour of it.
  const text = `First thing noticed ${suffix}`;
  await page.getByLabel("Add what you noticed this week").fill(text);
  await page.getByRole("button", { name: "Log it" }).click();
  await expect(page.getByText(text, { exact: true })).toBeVisible({ timeout: 20_000 });
});

test("the first run never asks for a second screen before the board", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("group", { name: "Choose sign in or create account" })
    .getByRole("button", { name: "Create account" })
    .click();
  await page.getByRole("button", { name: "Who ends up doing it" }).click();

  // The household setup form is the old second screen. It must not be on the
  // page while the account is being created.
  await expect(page.getByRole("button", { name: "Join with invite" })).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Start household" })).toBeVisible();
});

test("somebody waiting for an invitation is never given a household of their own", async ({
  page,
}) => {
  const suffix = Date.now().toString(36);

  await page.goto("/");
  await page
    .getByRole("group", { name: "Choose sign in or create account" })
    .getByRole("button", { name: "Create account" })
    .click();
  await page.getByRole("button", { name: "Who ends up doing it" }).click();
  await page.getByLabel("Your name").fill("Waiting");
  await page.getByLabel("Email").fill(`waiting-${suffix}@example.com`);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");

  // They expect to be invited, and the invitation has not arrived.
  await page.getByRole("radio", { name: /Join a household you were invited to/ }).check();
  await page.getByTestId("auth-submit").click();

  // The account exists; the household has not been chosen. The setup form
  // must be waiting on "join" — a household of their own would lock them out
  // of the one they were invited to, because Noticed supports one household
  // per account.
  await expect(
    page.getByRole("button", { name: "Join with invite" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Start household" })).not.toBeVisible();
});

/**
 * "Not now" has to mean not now.
 *
 * The activation nudge is the one panel that tells a household of one that the
 * product is waiting for a second person. It used to offer "Not now" and then
 * forget the answer on the next reload, which is the same as never having
 * offered the choice at all.
 */
test("not now is remembered after a reload", async ({ page }) => {
  await createOwner(page, "Solo");

  await expect(page.getByTestId("waiting-for-partner")).toBeVisible();
  await page.getByTestId("waiting-dismiss").click();
  await expect(page.getByTestId("waiting-for-partner")).not.toBeVisible();

  // A reload is the case that used to bring it straight back.
  await page.reload();
  await expect(page.getByLabel("Add what you noticed this week")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId("waiting-for-partner")).not.toBeVisible();
});
