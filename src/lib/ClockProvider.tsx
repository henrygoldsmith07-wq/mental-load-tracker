"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

/**
 * One clock for a whole screen.
 *
 * A screen that computes six things about the same history must not read the
 * clock six times: crossing a week or month boundary between two of them
 * produces two different verdicts about one household on one screen. This
 * provider is that single clock, and every panel on the board reads it.
 *
 * It is a CONTEXT rather than a hook, and that is the whole point. Four
 * panels each calling a `useClock()` hook get four clocks — four separate
 * `new Date()` reads that can disagree, and four separate tick schedules that
 * drift apart. A context hands every panel the same `Date` object, so "this
 * week" means the same week everywhere on the page.
 *
 * WHY THIS TICKED AT ALL. The clock used to be `useMemo(() => new Date(), [])`,
 * documented as "a new Date per render". It was not. `useMemo` with an empty
 * dependency list never invalidates, so the value was computed once and
 * cached for the lifetime of the component — frozen at mount, which is
 * exactly the failure this module was written to prevent.
 *
 * The cost of a frozen clock is not abstract. `daysOpen` refuses a row dated
 * more than `CLOCK_SKEW_TOLERANCE_MS` (five minutes) ahead of the reference
 * clock, on the grounds that a row from the future is clock skew rather than
 * a real capture. With the clock frozen at mount, a household that opened the
 * board and captured something an hour later had that capture treated as
 * future-dated and dropped from the load panel — "Nothing is open right now"
 * about a thing noticed seconds earlier, which is the exact sentence the
 * tolerance exists to prevent.
 *
 * So the clock advances. It ticks (rather than returning a new `Date` on
 * every render) for two reasons: a fresh object per render would invalidate
 * every `useMemo` keyed on it, and four panels reading the clock
 * independently would be four different verdicts again.
 *
 * Fifteen seconds is short enough that a capture is never more than fifteen
 * seconds ahead of the reference clock — a fifth of the five-minute
 * tolerance — and long enough that the board is not re-rendering six times a
 * minute for no reason. The tab going to sleep does not freeze it: on
 * becoming visible again the clock is read immediately, because a laptop
 * opened after lunch must not answer questions about lunch with a clock
 * from before it.
 */

/** How often the screen's clock is read again. */
const CLOCK_TICK_MS = 15_000;

const ClockContext = createContext<Date | null>(null);

export function ClockProvider({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const read = () => setNow(new Date());
    const timer = setInterval(read, CLOCK_TICK_MS);
    // A backgrounded tab throttles its timers, and a long sleep can leave the
    // clock minutes behind. Reading it the moment the tab comes back is what
    // keeps "open for 2 weeks" honest after a lunch break.
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return <ClockContext.Provider value={now}>{children}</ClockContext.Provider>;
}

/**
 * The screen's clock. The same `Date` object for every panel, until it ticks.
 *
 * Throws rather than falling back to a fresh `new Date()` when there is no
 * provider: a silent fallback would reintroduce exactly the several-clocks
 * problem this exists to remove, and would do it invisibly.
 */
export function useClock(): Date {
  const now = useContext(ClockContext);
  if (now === null) {
    throw new Error("useClock() must be used inside a <ClockProvider>.");
  }
  return now;
}
