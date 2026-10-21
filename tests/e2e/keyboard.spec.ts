import { capture, createOwner, expect, test } from "./helpers";
import type { Locator, Page } from "@playwright/test";

/**
 * The board's controls have to work without a mouse, and have to show where
 * the keyboard is.
 *
 * `tests/e2e/security.spec.ts` proves the sign-in form is keyboard operable
 * and that the board's controls are labelled. It does not prove the board's
 * own controls can be *driven* by keyboard, which is a different claim: a
 * control can be perfectly labelled and still be unreachable or invisible
 * when focused.
 *
 * The ring itself comes from one global rule —
 * `src/app/le-studio.css` sets `:focus-visible { outline: 2px solid
 * var(--ink) }` for every focusable thing in the product, and the per-control
 * `focus-visible:outline-*` utilities agree with it. That global rule is
 * why these controls are visible when focused, and it is what the third test
 * below protects: verified to fail when the rule is removed.
 *
 * These are the controls a household actually uses to record a fact: mark
 * something done, put your name against it, or take it back. They are also
 * the controls PR #19 resized and regrouped, so a regression in that work
 * should fail here rather than in someone's hands.
 */

/**
 * Focus an element the way a keyboard would.
 *
 * `element.focus()` on its own does not necessarily match `:focus-visible`,
 * which is what the focus ring is styled against. Tabbing away and back
 * does, because the browser only suppresses the ring for pointer interaction.
 */
async function focusByKeyboard(page: Page, locator: Locator) {
  await locator.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(locator).toBeFocused();
}

/**
 * Whether a focused element paints a focus indicator a sighted keyboard user
 * could see.
 *
 * Deliberately not "does it have a focus class" — that would pass on a ring
 * that never renders. This reads what the browser actually painted.
 *
 * The bar is a SOLID outline of at least 2px, not merely "something is
 * painted". Chrome's own default focus ring is a 1px `auto` outline, so a
 * looser check would pass on the browser default and would not notice the
 * app's ring being dropped. The app's ring is a 2px solid outline —
 * `--tw-outline-style: solid` for the per-control utilities, and
 * `outline: 2px solid var(--ink)` in the global `:focus-visible` rule in
 * `src/app/le-studio.css` — and that is what is being protected.
 */
async function visibleFocusIndicator(locator: Locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const outlineWidth = Number.parseFloat(style.outlineWidth || "0");
    return {
      solidOutline: style.outlineStyle === "solid" && outlineWidth >= 2,
      outlineWidth,
      outlineStyle: style.outlineStyle,
      shadowVisible: style.boxShadow !== "none" && style.boxShadow !== "",
    };
  });
}

test("the board's row controls can be driven with the keyboard alone", async ({ page }) => {
  await createOwner(page, "Keyboard owner");
  await capture(page, "Keyboard only item");

  // Take it back. A retraction is the only control on the board whose
  // mis-tap removes something, so it is the one that must be reachable and
  // reversible without a pointer.
  const retract = page.getByRole("button", { name: "That wasn't right" });
  await focusByKeyboard(page, retract);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Put this back" })).toBeVisible();

  // And put it back again, also by keyboard.
  const restore = page.getByRole("button", { name: "Put this back" });
  await focusByKeyboard(page, restore);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "That wasn't right" })).toBeVisible();

  // Put your name against it.
  const carry = page.getByRole("button", { name: "I have got this" });
  await focusByKeyboard(page, carry);
  await page.keyboard.press("Enter");
  const carried = page.getByRole("button", { name: "You have this" });
  await expect(carried).toBeVisible();
  await expect(carried).toHaveAttribute("aria-pressed", "true");

  // And mark it done.
  const resolve = page.getByRole("button", { name: "Mark as done" });
  await focusByKeyboard(page, resolve);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /Marked done/ })).toBeVisible();
});

test("a keyboard-focused board control shows a visible focus indicator", async ({ page }) => {
  await createOwner(page, "Focus owner");
  await capture(page, "Focus ring item");

  const controls = [
    page.getByRole("button", { name: "Mark as done" }),
    page.getByRole("button", { name: "I have got this" }),
    page.getByRole("button", { name: "That wasn't right" }),
  ];

  for (const control of controls) {
    await focusByKeyboard(page, control);
    const indicator = await visibleFocusIndicator(control);
    const name = (await control.getAttribute("aria-label")) ?? (await control.textContent())?.trim() ?? "";
    expect(
      indicator.solidOutline || indicator.shadowVisible,
      `the focused control "${name}" painted no solid focus ring ` +
        `(outline ${indicator.outlineWidth} ${indicator.outlineStyle})`,
    ).toBe(true);
  }
});

test("the weekly review can be opened and finished with the keyboard alone", async ({ page }) => {
  await createOwner(page, "Review keyboard owner");
  await capture(page, "Review keyboard item");

  // Opening the review is a choice, so the entry button has to be reachable
  // and operable without a pointer.
  const open = page.getByRole("button", { name: "Review this week" });
  await focusByKeyboard(page, open);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "What is still open" })).toBeVisible();

  // And so does finishing it. The review is the product; a ritual you cannot
  // complete from the keyboard is a ritual that quietly excludes someone.
  const finish = page.getByRole("button", { name: "Done with this week" });
  await focusByKeyboard(page, finish);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("review-finished")).toBeVisible();
});
