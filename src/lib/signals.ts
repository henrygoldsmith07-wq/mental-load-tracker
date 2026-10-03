import { api } from "./api";

/**
 * Privacy-safe product signals, from the client.
 *
 * Each call records only that a product moment happened — never capture text,
 * never names, never what the household wrote. The server keeps a fixed name
 * and a timestamp per household and nothing else (see
 * `src/lib/server/signals.ts`).
 *
 * Fire-and-forget by design: instrumentation must never block, retry, or
 * change what the household sees. A dropped signal is acceptable; a captured
 * sentence is not.
 */
export type ReviewSignal =
  | "weekly_review_opened"
  | "weekly_review_completed"
  | "forecast_viewed";

export function recordReviewSignal(householdId: string, name: ReviewSignal) {
  if (!householdId) return;
  void api(`/api/households/${householdId}/signals`, {
    method: "POST",
    body: JSON.stringify({ name }),
    headers: { "content-type": "application/json" },
  }).catch(() => {
    // Instrumentation is best-effort. Silence is the correct outcome.
  });
}
