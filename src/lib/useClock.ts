"use client";

import { useMemo } from "react";

/**
 * One Date for every computation on a screen, taken at render time.
 *
 * A screen that computes six things about the same history must not read the
 * clock six times: crossing a week or month boundary between two of them
 * produces two different verdicts about one household on one screen.
 *
 * The clock must ALSO be current. Freezing it in `useState` at mount is the
 * mistake this exists to prevent — a row captured after mount then looks
 * future-dated, and every age calculation that drops undated or future rows
 * silently discards it. That is how the weekly review came to answer "Nothing
 * is open right now." about something noticed seconds earlier.
 *
 * `useMemo` with an empty dependency list gives exactly what is wanted: a new
 * Date per render, stable within that render's six computations, never stale
 * across renders. Nothing here schedules a timer or subscribes to anything.
 */
export function useClock(): Date {
  return useMemo(() => new Date(), []);
}
