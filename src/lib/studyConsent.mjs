/**
 * Explicit opt-in switch for Noticed's optional research mode.
 *
 * Consent lives in device-local storage because joining assigns THIS
 * household to a randomized arm; every partner can see and revoke their own
 * choice, and the backend assignment itself stays immutable by design
 * (docs/eval-protocol.md).
 *
 * Kept pure over injected storage so `node --test` can exercise it directly.
 */

export const CONSENT_KEY = "noticed.study-consent.v4";

/** @returns {"granted" | "declined" | "undecided"} */
export function readStudyConsent(storage) {
  try {
    const value = storage.getItem(CONSENT_KEY);
    if (value === "granted" || value === "declined") return value;
    return "undecided";
  } catch {
    return "undecided";
  }
}

export function decideStudyConsent(storage, decision) {
  try {
    storage.setItem(CONSENT_KEY, decision);
  } catch {
    // Storage unavailable — study mode stays off rather than half-on.
  }
}

export function withdrawStudyConsent(storage) {
  try {
    storage.removeItem(CONSENT_KEY);
  } catch {
    // Nothing durable to remove.
  }
}
