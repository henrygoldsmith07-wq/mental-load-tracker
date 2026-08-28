"use client";

import { api, json } from "./api";
import type { HouseholdInvitation, HouseholdRole } from "./types";

export type HouseholdResult = { householdId: string; householdName: string; role: HouseholdRole };
export type InvitationResult = { invitationId: string; token: string; expiresAt: string };

async function result<T>(action: () => Promise<T>, fallback: string) {
  try {
    return { data: await action(), error: null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : fallback };
  }
}

export function createHousehold(displayName: string, color: string) {
  return result(
    () => api<HouseholdResult>("/api/households", json("POST", { displayName, color })),
    "Could not create the household.",
  );
}

export function acceptHouseholdInvitation(token: string, displayName: string, color: string) {
  return result(
    () => api<HouseholdResult>("/api/households/accept", json("POST", { token, displayName, color })),
    "That invitation is no longer valid.",
  );
}

export function claimLegacyHousehold(legacyCode: string, displayName: string, color: string) {
  return result(
    () => api<HouseholdResult>("/api/households/claim-legacy", json("POST", { legacyCode, displayName, color })),
    "That legacy household could not be migrated.",
  );
}

export function createHouseholdInvitation(householdId: string) {
  return result(
    () => api<InvitationResult>(`/api/households/${householdId}/invitations`, json("POST")),
    "Only the household owner can create invitations.",
  );
}

export async function listHouseholdInvitations(householdId: string) {
  try {
    return { data: await api<HouseholdInvitation[]>(`/api/households/${householdId}/invitations`), error: null };
  } catch (error) {
    return { data: [] as HouseholdInvitation[], error: error instanceof Error ? error.message : "Could not list invitations." };
  }
}

export async function revokeHouseholdInvitation(householdId: string, invitationId: string) {
  try {
    const data = await api<boolean>(`/api/households/${householdId}/invitations/${invitationId}`, json("DELETE"));
    return { data, error: null };
  } catch (error) {
    return { data: false, error: error instanceof Error ? error.message : "Could not revoke the invitation." };
  }
}
