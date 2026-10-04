import { api } from "./api";

/**
 * Product signals, from the client: content-minimised, household-scoped,
 * pseudonymous (see `src/lib/server/signals.ts` for the full semantics).
 *
 * Three signals only, all of which the client can honestly observe — a
 * person deliberately starting the weekly review, deliberately reaching its
 * end, and submitting the separate optional check-in. Everything else
 * (captures, resolutions, attribution, membership) is written server-side
 * inside the action itself and is not accepted over HTTP.
 *
 * Fire-and-forget by design: instrumentation must never block, retry, or
 * change what the household sees. A dropped signal is acceptable; a captured
 * sentence is not. Repeat sends are safe — the server keeps one row per
 * household, seat and week for these events, so retries cannot inflate
 * engagement counts.
 */
export type ClientSignal =
  | "weekly_review_opened"
  | "weekly_review_completed"
  | "weekly_check_in_answered";

export function recordReviewSignal(householdId: string, name: ClientSignal) {
  if (!householdId) return;
  void api(`/api/households/${householdId}/signals`, {
    method: "POST",
    body: JSON.stringify({ name }),
    headers: { "content-type": "application/json" },
  }).catch(() => {
    // Instrumentation is best-effort. Silence is the correct outcome.
  });
}
