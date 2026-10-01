import { test, expect, type Page } from "@playwright/test";

function email(label: string) {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `${slug}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
}

async function createAccount(page: Page, address: string) {
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.locator('button[type="submit"]').click();
}

async function createOwner(page: Page, label: string) {
  await page.goto("/");
  await createAccount(page, email(label));
  await expect(page.getByRole("button", { name: "Create household" })).toBeVisible();
  await page.getByLabel("Your name").fill(label);
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).toHaveURL(/\/board/);
}

test("two partners coordinate one household while another stays blind to it", async ({ browser }) => {
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const captureText = `School trip form needs signing Friday ${suffix}`;

  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Partner A");

  await pageA.getByTestId("invite-toggle").click();
  await pageA.getByTestId("create-invite").click();
  const inviteLink = await pageA.getByTestId("invite-link").inputValue();
  expect(inviteLink).toMatch(/#invite=[a-f0-9]{64}/);

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, email("partner-b"));
  await expect(pageB.getByRole("button", { name: "Join household" })).toBeVisible();
  await pageB.getByLabel("Your name").fill("Partner B");
  await pageB.getByRole("button", { name: "Join household" }).click();
  await expect(pageB).toHaveURL(/\/board/);

  await pageA.getByLabel("Add what you noticed this week").fill(captureText);
  await pageA.getByRole("button", { name: "Log it" }).click();
  await expect(pageA.getByText(captureText, { exact: true })).toBeVisible();
  await expect(pageB.getByText(captureText, { exact: true })).toBeVisible({ timeout: 25_000 });

  // Two different marks, and neither claims who did the work: capturing means
  // "this exists", marking done means "this is dealt with". Who actually did
  // it is a separate, optional answer offered afterwards.
  await pageB.getByRole("button", { name: "Mark as done" }).first().click();
  await expect(pageB.getByRole("button", { name: /Marked done/ }).first()).toBeVisible();

  // The attribution chips appear only once the item is done, one tap each,
  // and the row stays fully usable without touching them.
  await expect(pageB.getByRole("group", { name: "Who actually did this?" })).toBeVisible();
  await pageB.getByRole("button", { name: "Partner", exact: true }).click();
  await expect(pageB.getByRole("button", { name: "Partner", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await pageA.reload();
  await expect(pageA.getByTestId("invisible-work-memory")).toBeVisible({ timeout: 25_000 });
  await expect(pageA.getByText(/What do you think .* got done this week\? A few words/)).toBeVisible();
  await pageA.getByTestId("memory-guess").fill(captureText);
  await pageA.getByTestId("reveal-memory").click();
  await expect(pageA.getByText("You remembered 1 of 1 of the things they marked done.")).toBeVisible();
  await expect(pageA.getByRole("button", { name: /Marked done/ }).first()).toBeVisible();

  const contextC = await browser.newContext();
  const pageC = await contextC.newPage();
  await createOwner(pageC, "Outsider");
  await expect(pageC.getByText(captureText, { exact: true })).not.toBeVisible();

  await contextA.close();
  await contextB.close();
  await contextC.close();
});


test("same-name partners still count as different people", async ({ browser }) => {
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const captureText = `Same-name identity probe ${suffix}`;

  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Alex");

  await pageA.getByTestId("invite-toggle").click();
  await pageA.getByTestId("create-invite").click();
  const inviteLink = await pageA.getByTestId("invite-link").inputValue();

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, email("same-name-partner"));
  await pageB.getByLabel("Your name").fill("Alex");
  await pageB.getByRole("button", { name: "Join household" }).click();
  await expect(pageB).toHaveURL(/\/board/);

  await pageA.getByLabel("Add what you noticed this week").fill(captureText);
  await pageA.getByRole("button", { name: "Log it" }).click();
  await expect(pageB.getByText(captureText, { exact: true })).toBeVisible({ timeout: 25_000 });

  await pageB.getByRole("button", { name: "Mark as done" }).first().click();
  await expect(pageB.getByRole("button", { name: /Marked done/ }).first()).toBeVisible();

  await pageA.reload();
  await expect(pageA.getByTestId("invisible-work-memory")).toBeVisible({ timeout: 25_000 });
  await expect(pageA.getByText(/Before we show what Alex marked done/)).toBeVisible();

  await contextA.close();
  await contextB.close();
});
