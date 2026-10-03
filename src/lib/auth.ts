"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, json, type ApiError } from "./api";

export type AuthUser = { id: string; email: string; created_at: string };
export type AuthSession = { user: AuthUser };

type AuthState = {
  session: AuthSession | null;
  loading: boolean;
  error: string | null;
};
type AuthResult = { data: { session: AuthSession | null } | null; error: ApiError | null };

const AUTH_CHANGED = "noticed:auth-changed";

async function readSession(): Promise<AuthSession | null> {
  const result = await api<{ session: AuthSession | null }>("/api/auth/session");
  return result.session;
}

export function useAuth(): AuthState & {
  signOut: () => Promise<{ error: ApiError | null }>;
  refresh: () => Promise<void>;
} {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestGeneration = useRef(0);
  // Keep the session object identity stable across revalidations that return
  // the same account. A fresh object per refresh re-triggers every effect
  // downstream that lists `session` in its dependencies, which is exactly how
  // a membership 401 used to loop: refreshAuth → new object → effect rerun →
  // refreshAuth, flashing the whole app back to its splash screen each pass.
  const sessionRef = useRef<AuthSession | null>(null);

  const refresh = useCallback(async () => {
    const generation = ++requestGeneration.current;
    // Background revalidations must not blank the app. Only the first load
    // gates the UI on `loading`; a poll that follows never goes back.
    setLoading((current) => current && sessionRef.current === null);
    try {
      const next = await readSession();
      if (generation !== requestGeneration.current) return;
      const previous = sessionRef.current;
      const unchanged =
        previous?.user.id === next?.user.id &&
        previous?.user.email === next?.user.email;
      sessionRef.current = unchanged ? previous : next;
      setSession(sessionRef.current);
      setError(null);
    } catch (requestError) {
      if (generation !== requestGeneration.current) return;
      // A transport/server failure is not evidence that the user signed out.
      // Preserve the last verified session and surface a retryable error.
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not verify your session",
      );
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    // Session verification intentionally updates hook state after hydration.
    void refresh();
    const onAuthChanged = () => void refresh();
    window.addEventListener(AUTH_CHANGED, onAuthChanged);
    return () => {
      window.removeEventListener(AUTH_CHANGED, onAuthChanged);
    };
  }, [refresh]);

  const signOut = useCallback(async () => {
    try {
      await api<void>("/api/auth/logout", json("POST"));
      requestGeneration.current += 1;
      setSession(null);
      sessionRef.current = null;
      setError(null);
      window.dispatchEvent(new Event(AUTH_CHANGED));
      return { error: null };
    } catch (requestError) {
      return { error: requestError as ApiError };
    }
  }, []);

  return { session, loading, error, signOut, refresh };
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
