"use client";

import { useCallback, useEffect, useState } from "react";

export type DisplayPrefs = {
  largeText: boolean;
  reduceMotion: boolean;
  highContrast: boolean;
};

const KEY = "noticed.display-prefs.v1";

const DEFAULTS: DisplayPrefs = { largeText: false, reduceMotion: false, highContrast: false };

function read(): DisplayPrefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<DisplayPrefs>;
    return {
      largeText: parsed.largeText === true,
      reduceMotion: parsed.reduceMotion === true,
      highContrast: parsed.highContrast === true,
    };
  } catch {
    return DEFAULTS;
  }
}

export function useDisplayPrefs() {
  const [prefs, setPrefs] = useState<DisplayPrefs>(DEFAULTS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Preferences live in localStorage, which is only readable in the browser;
    // reading it after hydration is the point of this effect. The same pattern
    // `useCurrentMembership` and `useReviewProgress` use, for the same reason.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrefs(read());
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const root = document.documentElement;
    root.classList.toggle("large-text", prefs.largeText);
    root.classList.toggle("reduce-motion", prefs.reduceMotion);
    root.classList.toggle("high-contrast", prefs.highContrast);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      // Private mode: prefs apply for this session only.
    }
  }, [prefs, ready]);

  const set = useCallback((patch: Partial<DisplayPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  return { prefs, set, ready };
}
