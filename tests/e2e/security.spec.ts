import { test, expect, type Page } from "@playwright/test";

async function createOwner(page: Page) {
  const email = `owner-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  await page.goto("/");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.locator('button[type="submit"]').click();
  await expect(page.getByRole("button", { name: "Create household" })).toBeVisible();
  await page.getByLabel("Your name").fill("Test owner");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).toHaveURL(/\/board/);
  return email;
}

test("unauthenticated users reach the authentication gate", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in to Noticed" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
});

test("an authenticated owner can use invitation controls", async ({ page }) => {
  await createOwner(page);
  await expect(page.getByText("Invite someone to this household")).toBeVisible();
  await page.getByTestId("invite-toggle").click();
  await page.getByTestId("create-invite").click();
  await expect(page.getByTestId("invite-link")).toHaveValue(/#invite=[a-f0-9]{64}/);
});

test("the sign-in form is keyboard operable with labelled controls", async ({ page }) => {
  await page.goto("/");
  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password");
  await email.focus();
  await expect(email).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(password).toBeFocused();
  await expect(page.getByRole("group", { name: /sign in or create account/i })).toBeVisible();
});

test("the board exposes accessible capture and resolution controls", async ({ page }) => {
  await createOwner(page);
  const captureInput = page.getByLabel("Add what you noticed this week");
  await captureInput.fill("Accessibility probe item");
  await page.getByRole("button", { name: "Log it" }).click();
  await expect(page.getByText("Accessibility probe item")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark as I did this" }).first()).toBeVisible();
});


test("a failed logout keeps the user on the board with a retryable error", async ({ page }) => {
  await createOwner(page);
  await page.route("**/api/auth/logout", async (route) => {
    await route.abort();
  });

  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page).toHaveURL(/\/board/);
  await expect(
    page.getByRole("alert").filter({ hasText: "Could not sign out" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeEnabled();
});


test("a returning owner signs back into the existing household without onboarding", async ({ page }) => {
  const address = await createOwner(page);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Sign in to Noticed" })).toBeVisible();

  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.locator('button[type="submit"]').click();

  await expect(page).toHaveURL(/\/board\?household=/, { timeout: 15_000 });
  await expect(page.getByText("Invite someone to this household")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create household" })).not.toBeVisible();
});
