/**
 * Types for the attribution model.
 *
 * The module itself is plain .mjs so it is importable unchanged by the
 * node --test suites and by the client bundles. This file states the
 * contract and duplicates no logic.
 */

export const RESOLUTION_SCOPES: Array<"me" | "partner" | "together" | "unsure">;
export const SCOPE_LABELS: Record<string, string>;
export const SCOPE_PHRASES: Record<string, string>;
export const ATTRIBUTION_MIN_CLAIMS: number;
export const ATTRIBUTION_MIN_PER_PERSON: number;

export type ResolutionScope = "me" | "partner" | "together" | "unsure";

export type Doer = {
  scope: ResolutionScope | null;
  doerUserId: string | null;
  doerName: string | null;
  single: boolean;
  source: "attributed" | "shared" | "unknown" | "marker-only";
};

export type AttributionPerson = {
  userId: string | null;
  name: string;
  count: number;
  enough: boolean;
};

export type AttributionEvidence = {
  attributedCount: number;
  sharedCount: number;
  unsureCount: number;
  markedDoneCount: number;
  byPerson: AttributionPerson[];
  canComparePeople: boolean;
};

export function isResolutionScope(value: unknown): value is ResolutionScope;
export function resolveDoer(
  item: { resolution_scope?: unknown },
  people: {
    markerUserId?: string | null;
    partnerUserId?: string | null;
    markerName?: string | null;
    partnerName?: string | null;
  },
): Doer;
export function createDoerResolver(
  members: Array<{ user_id: string; display_name: string }> | null | undefined,
): (item: { resolved_by_user_id?: string | null; resolution_scope?: unknown }) => Doer;
export function attributionEvidence(
  items: Array<{ resolved?: boolean; resolution_scope?: unknown }> | null | undefined,
  resolveDoerFn: (item: never) => Doer,
): AttributionEvidence;
export function describeAttribution(
  evidence: AttributionEvidence | null | undefined,
): string | null;
