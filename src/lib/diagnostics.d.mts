/**
 * Hand-written declarations for `diagnostics.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single
 * implementation rather than two hand-maintained descriptions of it.
 *
 * The structural guarantee is the point: callers may pass whatever they like,
 * but only a bounded `class`, `context`, `outcome`, and error `code` are ever
 * copied out. Capture text, household names, emails, and invite tokens have
 * nowhere to go, even if a caller tries to smuggle them in.
 */

export type DiagnosticsClass = "api-query-failure" | "access-denied" | "write-failure";

export type DiagnosticEvent = {
  class: string;
  context: string;
  outcome: string;
  code?: string;
  at: string;
};

/** An event as the caller offers it: any field may be missing or hostile. */
export type DiagnosticInput = {
  class?: unknown;
  context?: unknown;
  outcome?: unknown;
  code?: unknown;
};

export type Diagnostics = {
  record: (event: DiagnosticInput) => DiagnosticEvent | null;
  isAccessDenial: (message: unknown) => boolean;
  /** Bounded counts keyed by class|context|outcome. Never any content. */
  snapshot: () => Record<string, number>;
  clear: () => void;
};

export function createDiagnostics(options?: {
  sink?: (line: string) => void;
}): Diagnostics;
