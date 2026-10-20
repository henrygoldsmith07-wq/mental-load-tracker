import { capture, createOwner, expect, openHouseholdSettings, test } from "./helpers";

/**
 * Every control on this board has to be reachable with a thumb.
 *
 * The capture box already held itself to 44px — the mobile spec asserted it
 * for the capture input and the "Log it" button, and nothing else was ever
 * measured. Everything else on the board was free to be whatever it was:
 *
 *   - the resolve toggle was a 32px circle, and it is the control every
 *     capture passes through
 *   - "That wasn't right" was a 16px text link, and it is the one control
 *     whose mis-tap takes something AWAY: a withdrawn capture disappears
 *     from every derived surface until somebody puts it back
 *   - the filter chips, the carry control, the attribution chips and the
 *     search box were all 36–38px
 *   - six settings disclosures were 20px, four of them with no visible
 *     keyboard focus ring at all
 *
 * So this measures every interactive control in every reachable state of the
 * board, at phone width, and requires the same 44px the capture box already
 * met. A control inside a `<label>` counts as the label's size, because the
 * label is what actually receives the tap.
 */

const MIN_TARGET_PX = 44;

type Undersized = { label: string; width: number; height: number };

async function undersizedControls(
  page: import("@playwright/test").Page,
): Promise<Undersized[]> {
  return page.evaluate((min) => {
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>(
        "button, input, textarea, select, [role=button], [role=switch], [role=tab]",
      ),
    );
    const out: { label: string; width: number; height: number }[] = [];

    for (const el of controls) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue; // not rendered

      // A control wrapped in a label is activated by tapping the label, so
      // the label is its real target.
      const label = el.closest("label");
      const labelBox = label?.getBoundingClientRect();
      const height = Math.max(box.height, labelBox?.height ?? 0);
      const width = Math.max(box.width, labelBox?.width ?? 0);

      if (height >= min) continue;

      out.push({
        label:
          el.getAttribute("aria-label") ||
          (el.textContent ?? "").trim().slice(0, 40) ||
          el.getAttribute("placeholder") ||
          el.tagName,
        width: Math.round(width),
        height: Math.round(height),
      });
    }
    return out;
  }, MIN_TARGET_PX);
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("every control on the board is reachable with a thumb", async ({ page }) => {
  await createOwner(page, "Thumb owner");
  await capture(page, "School form needs signing");
  await capture(page, "We are nearly out of washing tablets");
  await page.waitForTimeout(400);

  const states: { where: string; undersized: Undersized[] }[] = [];
  const record = async (where: string) => {
    states.push({ where, undersized: await undersizedControls(page) });
  };

  await record("board with captures");

  // Carrying a row reveals the carry control and its "only you can say this"
  // note; resolving one reveals the attribution chips and the finished-row
  // toggle. Both are states a household reaches within a minute of arriving.
  await page.getByRole("button", { name: "I have got this" }).first().click();
  await page.waitForTimeout(400);
  await record("after carrying");

  await page.getByRole("button", { name: "Mark as done" }).first().click();
  await page.waitForTimeout(600);
  await record("after resolving");

  // The review, and the optional check-in inside it.
  await page.getByRole("button", { name: "Review this week" }).click();
  await page.waitForTimeout(800);
  await record("review open");

  const skip = page.getByRole("button", { name: "Not this week" });
  if (await skip.isVisible().catch(() => false)) {
    await skip.click();
    await page.waitForTimeout(600);
  }
  await record("review settled");

  // Every administration panel at once, which is where the 20px disclosures
  // and the reading-comfort checkboxes were hiding.
  await openHouseholdSettings(page);
  await page.waitForTimeout(800);
  await record("settings open");

  // And the filter bar with a live query, so the "Clear" control is measured
  // in the state where it actually exists.
  await page.getByLabel("Search captures").fill("school");
  await page.waitForTimeout(500);
  await record("search active");

  const failures = states
    .filter((state) => state.undersized.length > 0)
    .map(
      (state) =>
        `${state.where}: ` +
        state.undersized.map((c) => `"${c.label}" ${c.width}x${c.height}`).join(", "),
    );

  expect(failures, `controls smaller than ${MIN_TARGET_PX}px:\n${failures.join("\n")}`).toEqual(
    [],
  );
});
