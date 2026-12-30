import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * Shared helpers for the end-to-end suite.
 *
 * Two rules shape everything here:
 *
 *  - Wait on product state, never on time. Every helper ends by asserting
 *    something the user can see, so a slow machine extends the wait instead of
 *    turning into a flake.
 *  - Each browser context gets its own `x-forwarded-for`. The backend limits
 *    registration per client address; the whole suite runs from one machine,
 *    so without this the seventh sign-up in a run looks like abuse and every
 *    later test dies on "Too many attempts". Real users each have their own
 *    address, so this is the honest simulation, not a bypass.
 */

let ipCounter = 0;

function uniqueIp() {
  ipCounter = (ipCounter % 200) + 2;
  return `203.0.113.${ipCounter}`;
}

export const test = base.extend({
  extraHTTPHeaders: async ({}, passHeaders) => {
    await passHeaders({ "x-forwarded-for": uniqueIp() });
  },
});

export { expect };

export function randomEmail(label: string) {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `${slug}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
}

export async function isolatedContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": uniqueIp() } });
}

/**
 * Fill in the account part of the landing form.
 *
 * The first run is one form: an account, a name, a colour and a household
 * choice. This fills the first two of those and leaves the household to the
 * caller, because the three household paths end differently.
 */
async function fillAccountForm(page: Page, address: string, label: string) {
  await page
    .getByRole("group", { name: "Choose sign in or create account" })
    .getByRole("button", { name: "Create account" })
    .click();
  await page.getByRole("button", { name: "Who ends up doing it" }).click();
  await page.getByLabel("Your name").fill(label);
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
}

/**
 * Create an account, and leave the household for later.
 *
 * The person signs up expecting to be invited, but the invitation has not
 * arrived yet. They must not be given a household of their own: Noticed
 * supports one household per account, so a household of their own would lock
 * them out of the one they were invited to.
 */
export async function signUp(page: Page, address: string, label = "Waiting") {
  await fillAccountForm(page, address, label);
  await page.getByRole("radio", { name: /Join a household you were invited to/ }).check();
  await page.getByTestId("auth-submit").click();
  await expect(page.getByLabel("Your name")).toBeVisible();
}

/**
 * Create an account and join the household the invitation link points at.
 *
 * Never re-navigates: an invitation arrives as a `#invite=` fragment, and a
 * bare `goto("/")` would discard it, silently turning "Join household" back
 * into "Start".
 */
export async function createAccount(page: Page, address: string, label: string) {
  await fillAccountForm(page, address, label);
  await page.getByTestId("auth-submit").click();
  await expect(page.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });
}

/**
 * Sign up and start a household — the whole first run, in one form and one
 * submission — waiting on the board itself rather than the URL: the URL
 * changes before the board has anything on it.
 */
export async function createOwner(page: Page, label: string) {
  const address = randomEmail(label);
  await page.goto("/");
  await fillAccountForm(page, address, label);
  await page.getByTestId("auth-submit").click();
  await expect(page.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });
  return address;
}

export async function signIn(page: Page, address: string) {
  await page.goto("/");
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
  await expect(page.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });
}

/** Invitations live inside the household disclosure, deliberately secondary. */
export async function openHouseholdSettings(page: Page) {
  const disclosure = page.getByRole("button", { name: "Household and settings" });
  if ((await disclosure.getAttribute("aria-expanded")) !== "true") {
    await disclosure.click();
  }
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
}

export async function createInviteLink(page: Page) {
  await openHouseholdSettings(page);
  await page.getByTestId("invite-toggle").click();
  await page.getByTestId("create-invite").click();
  const link = await page.getByTestId("invite-link").inputValue();
  expect(link).toMatch(/#invite=[a-f0-9]{64}/);
  return link;
}

/** Capture one item and wait for it to appear in the shared record. */
export async function capture(page: Page, text: string) {
  await page.getByLabel("Add what you noticed this week").fill(text);
  await page.getByRole("button", { name: "Log it" }).click();
  await expect(page.getByText(text, { exact: true })).toBeVisible({ timeout: 20_000 });
  // The row appears before the POST and its confirmation announcement finish.
  // Wait for the form to leave its "Saving…" state, which happens after
  // `onCaptured` has fired, so a test that acts next cannot have the capture
  // announcement land on top of the next one (the review-open race that made
  // review.spec.ts flaky under CI load).
  await expect(page.getByRole("button", { name: "Log it" })).toBeVisible({ timeout: 20_000 });
}

export function testSuffix() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
