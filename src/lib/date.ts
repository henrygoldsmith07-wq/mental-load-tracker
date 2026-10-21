import { weekKeyOf } from "./rhythm.mjs";

export function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Week boundaries are not redefined here. This used to subtract `getDay()`
 * again, which happened to agree with the rhythm engine — but a second
 * implementation of "what week is this" is exactly how two panels end up
 * disagreeing, so it now reads the one definition. Kept as a Date-returning
 * helper because callers need a boundary instant, not a key.
 */
export function startOfWeek(date: Date): Date {
  return new Date(`${weekKeyOf(date)}T00:00:00`);
}

export function isSameDay(a: Date, b: Date): boolean {
  return startOfDay(a).getTime() === startOfDay(b).getTime();
}

export function isSameWeek(a: Date, b: Date): boolean {
  return weekKeyOf(a) === weekKeyOf(b);
}

/**
 * How long ago a capture happened, as one self-contained phrase.
 *
 * Always carries its own connector. It previously returned a bare
 * `toLocaleDateString()` past a week, which left the row reading
 * "Sam noticed · this exists · 14/03/2025" — a dangling separator and a date
 * with no relation word in front of it.
 *
 * The clock is passed in so the row and the review cannot disagree about how
 * long ago something happened. It defaults to the system clock for callers
 * outside a screen that has one.
 */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diffMs = now.getTime() - then;
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return `on ${new Date(iso).toLocaleDateString()}`;
}
