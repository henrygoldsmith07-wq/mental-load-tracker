"use client";

import { api, json } from "./api";
import type {
  HouseholdAuditEvent,
  HouseholdInvitation,
  HouseholdMember,
  HouseholdRole,
} from "./types";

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


export async function listHouseholdMembers(householdId: string) {
  try {
    return {
      data: await api<HouseholdMember[]>(`/api/households/${householdId}/members`),
      error: null,
    };
  } catch (error) {
    return {
      data: [] as HouseholdMember[],
      error: error instanceof Error ? error.message : "Could not load household members.",
    };
  }
}

export function removeHouseholdMember(householdId: string, userId: string) {
  return result(
    () => api<boolean>(`/api/households/${householdId}/members/${userId}`, json("DELETE")),
    "Could not remove that household member.",
  );
}

export function transferHouseholdOwnership(householdId: string, userId: string) {
  return result(
    () => api<boolean>(`/api/households/${householdId}/transfer`, json("POST", { userId })),
    "Could not transfer household ownership.",
  );
}

export function leaveHousehold(householdId: string) {
  return result(
    () => api<boolean>(`/api/households/${householdId}/leave`, json("POST")),
    "Could not leave the household.",
  );
}

export function deleteHousehold(householdId: string) {
  return result(
    () => api<boolean>(`/api/households/${householdId}`, json("DELETE")),
    "Could not delete the household.",
  );
}

export async function listHouseholdAuditEvents(householdId: string) {
  try {
    return {
      data: await api<HouseholdAuditEvent[]>(`/api/households/${householdId}/audit`),
      error: null,
    };
  } catch (error) {
    return {
      data: [] as HouseholdAuditEvent[],
      error: error instanceof Error ? error.message : "Could not load household history.",
    };
  }
}
