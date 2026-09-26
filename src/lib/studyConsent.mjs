/**
 * Explicit opt-in switch for Noticed's optional research mode.
 * Ordinary product use is never randomized.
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
  if (decision !== "granted" && decision !== "declined") return false;
  try {
    storage.setItem(CONSENT_KEY, decision);
    return true;
  } catch {
    return false;
  }
}

export function withdrawStudyConsent(storage) {
  try {
    storage.removeItem(CONSENT_KEY);
    return true;
  } catch {
    return false;
  }
}
