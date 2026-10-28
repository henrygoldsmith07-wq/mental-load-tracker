/**
 * Hand-written declarations for `studyConsent.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single
 * implementation rather than two hand-maintained descriptions of it.
 *
 * Explicit opt-in switch for Noticed's optional research mode. Ordinary
 * product use is never randomized.
 */

/** The slice of browser storage the consent switch needs. */
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const CONSENT_KEY: string;

export type StudyConsent = "granted" | "declined" | "undecided";

export function readStudyConsent(storage: StorageLike | null | undefined): StudyConsent;

/** Only an explicit grant or decline is stored; anything else is refused. */
export function decideStudyConsent(
  storage: StorageLike | null | undefined,
  decision: StudyConsent,
): boolean;

export function withdrawStudyConsent(storage: StorageLike | null | undefined): boolean;
