import {
  capture,
  createOwner,
  expect,
  test,
  testSuffix,
} from "./helpers";

/**
 * Mobile is a primary interface, so this runs the core loop on a phone-sized
 * viewport in dark mode and asserts what a household actually needs:
 *
 *  - the capture action is the first thing in reach and comfortably tappable
 *  - the page does not scroll sideways
 *  - dark mode is genuinely applied, not just the light theme inverted
 *  - the weekly review reads as one narrative, not a wall of panels
 *
 * No arbitrary waits, no screenshot diffing: every assertion is product state.
 */

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  colorScheme: "dark",
});

test("the mobile board puts capture first and stays one column wide", async ({ page }) => {
  await createOwner(page, "Phone owner");

  // Nothing requires sideways scrolling on a phone-width screen.
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);

  // Capture is the strongest action and the first interactive control.
  const captureInput = page.getByLabel("Add what you noticed this week");
  await expect(captureInput).toBeVisible();
  const inputBox = await captureInput.boundingBox();
  expect(inputBox).not.toBeNull();
  expect(inputBox!.height).toBeGreaterThanOrEqual(44);
  expect(inputBox!.y).toBeLessThan(500);

  const logButton = page.getByRole("button", { name: "Log it" });
  await expect(logButton).toBeVisible();
  const buttonBox = await logButton.boundingBox();
  expect(buttonBox).not.toBeNull();
  expect(buttonBox!.height).toBeGreaterThanOrEqual(44);
});

test("dark mode is applied to the board and the weekly review reads as one narrative", async ({
  page,
}) => {
  const suffix = testSuffix();
  await createOwner(page, "Night owner");
  await capture(page, `Dark mode probe ${suffix}`);

  // Dark mode genuinely applies: the root carries the dark theme and the
  // canvas flips to the dark token. The token system flips colours itself
  // (le-studio.css), so the check is that the theme is active and the page is
  // actually dark — not a specific palette value on one button.
  const theme = await page.evaluate(() => {
    const root = document.documentElement;
    const canvas = getComputedStyle(document.body).backgroundColor;
    return { hasDark: root.classList.contains("dark"), canvas };
  });
  expect(theme.hasDark).toBe(true);
  const channels = theme.canvas.match(/\d+/g)?.map(Number) ?? [];
  expect(channels.length).toBeGreaterThanOrEqual(3);
  for (const channel of channels.slice(0, 3)) {
    expect(channel).toBeLessThan(80);
  }

  // One review, not five cards: the entry point is a deliberate action, the
  // guided steps appear in order under a single heading once entered, and the
  // deeper patterns stay folded behind their own disclosure — revealed only
  // once the optional check-in is settled, which is the pre-reveal gate.
  await expect(page.getByRole("heading", { name: "Weekly review" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review this week" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /What happened/ })).toBeHidden();
  await page.getByRole("button", { name: "Review this week" }).click();
  await expect(page.getByRole("heading", { name: /What happened/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /A conversation prompt/ })).toBeVisible();

  // The review has a clear end.
  await expect(page.getByRole("button", { name: "Done with this week" })).toBeVisible();

  const patternsDisclosure = page.getByRole("button", { name: "Patterns over time" });
  await expect(patternsDisclosure).toBeHidden();
  await page.getByRole("button", { name: "Not this week" }).click();
  await expect(patternsDisclosure).toBeVisible();

  // The review still fits the column.
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
});
