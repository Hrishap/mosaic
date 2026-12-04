"use client";

import { useEffect } from "react";
import { usePreferences } from "../store/preferences";
import { useShell } from "../store/shell";
import { effectiveTheme, sceneFromSearch } from "./scenes";

// A scene's theme override is display-only: never written to storage, dropped when the user picks a theme.
export function ThemeOverride() {
  const theme = usePreferences((p) => p.theme);
  const override = useShell((s) => s.themeOverride);
  // The page applies its scene after this component's effects; seed the override first so the pre-painted theme holds.
  useEffect(() => {
    if (window.location.pathname === "/") useShell.setState({ themeOverride: sceneFromSearch(window.location.search).state.themeOverride });
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme(theme, useShell.getState().themeOverride);
  }, [theme, override]);
  useEffect(
    () =>
      usePreferences.subscribe((p, prev) => {
        if (p.theme !== prev.theme) useShell.setState({ themeOverride: null });
        // The store's own apply() writes data-theme right after notifying; write after it so the override wins.
        queueMicrotask(() => {
          document.documentElement.dataset.theme = effectiveTheme(p.theme, useShell.getState().themeOverride);
        });
      }),
    [],
  );
  return null;
}
