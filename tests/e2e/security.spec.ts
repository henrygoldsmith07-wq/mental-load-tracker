import {
  capture,
  createAccount,
  createInviteLink,
  createOwner,
  expect,
  isolatedContext,
  openHouseholdSettings,
  test,
  testSuffix,
} from "./helpers";

test("unauthenticated users reach the authentication gate", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in to Noticed" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
});

test("invitation controls stay secondary, inside the household disclosure", async ({ page }) => {
  await createOwner(page, "Test owner");

  // Secondary by design: nothing about invitations is visible until the
  // household disclosure is opened, so it cannot compete with capture.
  await expect(page.getByTestId("invite-toggle")).toBeHidden();
  await openHouseholdSettings(page);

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
  await createOwner(page, "A11y owner");

  const captureInput = page.getByLabel("Add what you noticed this week");
  await captureInput.fill("Accessibility probe item");
  await page.getByRole("button", { name: "Log it" }).click();
  // Matched exactly, because the board also keeps a live region that repeats
  // what was just captured — a loose match would find that as well.
  await expect(page.getByText("Accessibility probe item", { exact: true })).toBeVisible();

  // "Mark as done" is a mark of the item's state, not a claim about who did
  // the work — the old "Mark as I did this" label asserted something the
  // record cannot know.
  const resolveButton = page.getByRole("button", { name: "Mark as done" }).first();
  await expect(resolveButton).toBeVisible();
  await expect(resolveButton).toHaveAttribute("aria-pressed", "false");
  await resolveButton.click();
  await expect(page.getByRole("button", { name: /Marked done/ }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // The optional attribution group appears only after the mark, and is fully
  // labelled.
  await expect(page.getByRole("group", { name: "Who actually did this?" })).toBeVisible();
});

test("a failed logout keeps the user on the board with a retryable error", async ({ page }) => {
  await createOwner(page, "Logout owner");
  await page.route("**/api/auth/logout", async (route) => {
    await route.abort();
  });

  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page.getByLabel("Add what you noticed this week")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "Could not sign out" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeEnabled();
});

test("a returning owner signs back into the existing household without onboarding", async ({
  page,
}) => {
  const address = await createOwner(page, "Returning owner");

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Noticed" })).toBeVisible();

  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();

  await expect(page.getByLabel("Add what you noticed this week")).toBeVisible({ timeout: 20_000 });
  // A returning person is not asked to set a household up again: the account
  // already has one, and the household choice is only for a first run.
  await expect(page.getByRole("radio", { name: /Start a household/ })).not.toBeVisible();
  await expect(page.getByTestId("auth-submit")).not.toBeVisible();
});

test("offline captures stay visible, queued, and clearly unsynced", async ({ page }) => {
  await createOwner(page, "Offline owner");

  // Kill every API write before capturing: the row must appear instantly as
  // pending rather than waiting on the network.
  await page.route("**/api/households/*/items", async (route) => {
    if (route.request().method() === "POST") await route.abort();
    else await route.continue();
  });

  await page.getByLabel("Add what you noticed this week").fill("Offline capture probe");
  await page.getByRole("button", { name: "Log it" }).click();

  // Scoped to the feed row rather than matched loosely across the page: a
  // queued row carries an inline "saving…" badge inside the same text node,
  // so an exact match finds nothing — and the board's live region repeats
  // what was just captured, which a loose match would also find.
  await expect(
    page.getByRole("listitem").filter({ hasText: "Offline capture probe" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Not saved yet" }).first()).toBeVisible();
  // The board announces both sync notices as status; either one proving the
  // write is unsynced is enough, so take the first match.
  await expect(
    page.getByRole("status").filter({ hasText: /waiting to sync|cannot sync/ }).first(),
  ).toBeVisible();
});

test("a full two-person session keeps attribution optional and non-interrupting", async ({
  browser,
}) => {
  // Resolved items stay readable and the attribution answer can be given,
  // changed, or left alone without blocking anything.
  const suffix = testSuffix();
  const contextA = await isolatedContext(browser);
  const pageA = await contextA.newPage();
  await createOwner(pageA, "Owner C");
  const inviteLink = await createInviteLink(pageA);

  const contextB = await isolatedContext(browser);
  const pageB = await contextB.newPage();
  await pageB.goto(inviteLink);
  await createAccount(pageB, `partner-c-${suffix}@example.com`, "Partner C");

  await capture(pageA, `Shared errand ${suffix}`);
  await expect(pageB.getByText(`Shared errand ${suffix}`, { exact: true })).toBeVisible({
    timeout: 25_000,
  });

  await pageB.getByRole("button", { name: "Mark as done" }).first().click();
  const attribution = pageB.getByRole("group", { name: "Who actually did this?" });
  await expect(attribution).toBeVisible();

  // Choosing and un-choosing is one tap each and never blocks the row.
  await attribution.getByRole("button", { name: "Me", exact: true }).click();
  await expect(attribution.getByRole("button", { name: "Me", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await attribution.getByRole("button", { name: "Me", exact: true }).click();
  await expect(attribution.getByRole("button", { name: "Me", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  await contextA.close();
  await contextB.close();
});

test("production security headers match the documented policy", async ({ request }) => {
  // The response itself is the contract: these assertions would fail if a
  // header were renamed, dropped, or weakened — including the one documented
  // residual risk, which is asserted rather than assumed.
  const response = await request.get("/");
  const headers = response.headers();

  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  expect(headers["cross-origin-resource-policy"]).toBe("same-origin");

  const csp = headers["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self' 'unsafe-inline'");
  expect(csp).toContain("script-src-attr 'none'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("base-uri 'self'");
  // Exactly one script-src: a repeated directive is silently ignored after
  // the first, so a second one would be dead text pretending to be policy.
  expect(csp.match(/script-src[^-]/g)).toHaveLength(1);
});
