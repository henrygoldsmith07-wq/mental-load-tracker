import { capture, createOwner, expect, test } from "./helpers";

/**
 * A capture made after the board was opened is still counted as open.
 *
 * The screen's clock used to be `useMemo(() => new Date(), [])`, documented as
 * "a new Date per render". It was not: `useMemo` with an empty dependency list
 * never invalidates, so the clock was frozen at mount for the life of the
 * screen. The module's own comment says what that is not allowed to do — "the
 * clock must ALSO be current… freezing it in `useState` at mount is the
 * mistake this exists to prevent."
 *
 * The cost is not abstract. `daysOpen` refuses a row dated more than
 * `CLOCK_SKEW_TOLERANCE_MS` — five minutes — ahead of the reference clock,
 * because a row from the future is clock skew rather than a real capture. With
 * the clock frozen at mount, a household that opened the board and captured
 * something an hour later had that capture treated as future-dated and
 * dropped from the load panel: "Nothing is open right now" about a thing
 * noticed seconds earlier. That is the exact sentence the tolerance exists to
 * prevent.
 *
 * The test reproduces it by putting the BROWSER's clock two hours behind the
 * server's, which is what a capture made later looks like to a clock that
 * never advances. The server stamps `created_at` with its own clock, so the
 * capture is two hours in the future from the browser's point of view. The
 * browser's clock is then allowed to catch up, as real time would.
 *
 * A frozen clock fails here. A current one passes.
 */
test("a capture made after the board was opened is still counted as open", async ({
  page,
}) => {
  // Two hours behind the server's clock. `setFixedTime` pins the browser's
  // clock while leaving timers running, so the app's own interval still
  // fires and can read the new time when it is moved.
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await page.clock.setFixedTime(twoHoursAgo);

  await createOwner(page, "Clock owner");
  await capture(page, "School form needs signing");

  // The browser's clock catches up with the server's, as real time does. The
  // screen's clock has to notice and follow, or the capture stays future-
  // dated for as long as the tab is open.
  await page.clock.setFixedTime(new Date());

  await page.getByRole("button", { name: "Review this week" }).click();

  // One open thing, and it is the one just captured. A frozen clock drops it
  // as future-dated and the step answers "Nothing is open right now."
  await expect(page.getByText("1 thing is still open.")).toBeVisible({
    timeout: 45_000,
  });
});
