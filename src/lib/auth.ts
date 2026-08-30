"use client";

import { useCallback, useEffect, useState } from "react";
import { signIn as authSignIn, signOut as authSignOut } from "next-auth/react";
import { api, json, type ApiError } from "./api";

export type AuthUser = { id: string; email: string; created_at: string };
export type AuthSession = { user: AuthUser };

type AuthState = { session: AuthSession | null; loading: boolean };
type AuthResult = { data: { session: AuthSession | null } | null; error: ApiError | null };

const AUTH_CHANGED = "noticed:auth-changed";

/**
 * Auth.js publishes the current session at /api/auth/session. It answers `{}`
 * when signed out rather than an error, so an empty user is the signed-out
 * state, not a failure.
 */
async function readSession(): Promise<AuthSession | null> {
  const response = await fetch("/api/auth/session", { headers: { accept: "application/json" } });
  if (!response.ok) return null;
  const session = (await response.json()) as { user?: { id?: string; email?: string } };
  if (!session?.user?.id) return null;
  return { user: { id: session.user.id, email: session.user.email ?? "", created_at: "" } };
}

export function useAuth(): AuthState & { signOut: () => Promise<{ error: ApiError | null }> } {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      readSession()
        .then((next) => { if (mounted) setSession(next); })
        .catch(() => { if (mounted) setSession(null); })
        .finally(() => { if (mounted) setLoading(false); });
    };
    refresh();
    window.addEventListener(AUTH_CHANGED, refresh);
    return () => {
      mounted = false;
      window.removeEventListener(AUTH_CHANGED, refresh);
    };
  }, []);

  const signOut = useCallback(async () => {
    try {
      // `redirect: false` keeps the user on the page and lets the app react.
      await authSignOut({ redirect: false });
      setSession(null);
      window.dispatchEvent(new Event(AUTH_CHANGED));
      return { error: null };
    } catch (error) {
      return { error: error as ApiError };
    }
  }, []);

  return { session, loading, signOut };
}

async function establishSession(email: string, password: string): Promise<AuthResult> {
  // Auth.js reports a rejected credential as `{ error }` rather than throwing.
  const result = await authSignIn("credentials", { email, password, redirect: false }).catch(
    () => ({ error: "network" }) as { error?: string },
  );
  if (result?.error) {
    return {
      data: null,
      error: { code: "invalid_credentials", message: "Email or password is incorrect" } as ApiError,
    };
  }
  const session = await readSession();
  window.dispatchEvent(new Event(AUTH_CHANGED));
  return { data: { session }, error: null };
}

export function signInWithPassword(email: string, password: string) {
  return establishSession(email, password);
}

/**
 * Hands off to Google. This one DOES redirect — the OAuth consent screen is a
 * full navigation by nature — and Google returns the browser here with the
 * session cookie already set.
 */
export async function signInWithGoogle(callbackUrl = "/"): Promise<void> {
  await authSignIn("google", { callbackUrl });
}

export async function signUpWithPassword(email: string, password: string): Promise<AuthResult> {
  try {
    // Registration no longer mints a session; sign the new account in after.
    await api<{ user: { id: string } }>("/api/register", json("POST", { email, password }));
  } catch (error) {
    return { data: null, error: error as ApiError };
  }
  return establishSession(email, password);
}
