"use client";

import { useCallback, useEffect, useState } from "react";
import { api, json, type ApiError } from "./api";

export type AuthUser = { id: string; email: string; created_at: string };
export type AuthSession = { user: AuthUser };

type AuthState = { session: AuthSession | null; loading: boolean };
type AuthResult = { data: { session: AuthSession | null } | null; error: ApiError | null };

const AUTH_CHANGED = "noticed:auth-changed";

async function readSession(): Promise<AuthSession | null> {
  const result = await api<{ session: AuthSession | null }>("/api/auth/session");
  return result.session;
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
      await api<void>("/api/auth/logout", json("POST"));
      setSession(null);
      window.dispatchEvent(new Event(AUTH_CHANGED));
      return { error: null };
    } catch (error) {
      return { error: error as ApiError };
    }
  }, []);

  return { session, loading, signOut };
}

async function authenticate(path: string, email: string, password: string): Promise<AuthResult> {
  try {
    const data = await api<{ session: AuthSession }>(path, json("POST", { email, password }));
    window.dispatchEvent(new Event(AUTH_CHANGED));
    return { data, error: null };
  } catch (error) {
    return { data: null, error: error as ApiError };
  }
}

export function signInWithPassword(email: string, password: string) {
  return authenticate("/api/auth/login", email, password);
}

export function signUpWithPassword(email: string, password: string) {
  return authenticate("/api/auth/register", email, password);
}
