/**
 * Types for the carrying model.
 *
 * The module itself is plain .mjs so it is importable unchanged by the
 * node --test suites and by the client bundles. This file states the
 * contract and duplicates no logic.
 */

export function isCarriedBy(value: unknown): value is true;

export type CarryDescription = {
  carrying: boolean;
  self: boolean;
  /** True when this comes from a standing responsibility, not this row. */
  standing: boolean;
  label: string | null;
};

export function describeCarry(
  item:
    | {
        carried_by_user_id?: string | null;
        /** Read-only; added by `withResponsibilityCarries`. */
        responsibility_carried_by?: string | null;
      }
    | null
    | undefined,
  viewer?: { userId?: string | null; displayName?: string | null; partnerName?: string | null },
): CarryDescription;

export type OpenByCarry = {
  open: number;
  carried: number;
  unheld: Array<{ id?: string; carried_by_user_id?: string | null }>;
};

export function splitOpenByCarry(items: Array<object> | null | undefined): OpenByCarry;