"use client";

import { api, json } from "./api";

export type AccountRequirements = {
  ownedHouseholds: Array<{ householdId: string; householdName: string; isSoleMember: boolean }>;
  canDelete: boolean;
  reason: "sole_owner" | "transfer_or_delete_household" | null;
};

export async function fetchAccountRequirements() {
  try {
    const data = await api<AccountRequirements>("/api/auth/account");
    return { data, error: null as string | null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : "Could not check your account." };
  }
}

export async function updateHouseholdProfile(householdId: string, displayName: string, color: string) {
  try {
    await api(`/api/households/${householdId}/profile`, json("PATCH", { displayName, color }));
    return { error: null as string | null };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not save your profile." };
  }
}

export async function renameHousehold(householdId: string, name: string) {
  try {
    const data = await api<{ householdName: string }>(
      `/api/households/${householdId}/rename`,
      json("PATCH", { name }),
    );
    return { data, error: null as string | null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : "Could not rename the household." };
  }
}

export async function changeAccountPassword(currentPassword: string, newPassword: string) {
  try {
    const result = await api<{ revokedSessions: number }>(
      "/api/auth/password",
      json("POST", { currentPassword, newPassword }),
    );
    return { data: result, error: null as string | null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : "Could not change your password." };
  }
}

export async function deleteOwnAccount(deleteHouseholds: boolean) {
  try {
    await api("/api/auth/account", json("DELETE", { deleteHouseholds }));
    return { error: null as string | null };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not delete your account." };
  }
}
