"use client";

import { usePreferences } from "../store/preferences";

/** Night light and brightness as a see-through layer over the stage: a simulation, no display is touched. */
export function Screen() {
  const night = usePreferences((s) => s.night === "on");
  const bright = usePreferences((s) => s.bright);
  if (!night && bright >= 100) return null;
  // shortcut: a wash over the whole stage lowers contrast at the low end; a real shell sets the panel instead.
  return <div aria-hidden="true" data-testid="screen" style={{ position: "absolute", inset: 0, zIndex: 950, pointerEvents: "none", background: night ? "var(--night)" : undefined, boxShadow: bright < 100 ? `inset 0 0 0 999px rgb(0 0 0 / ${((100 - bright) / 140).toFixed(2)})` : undefined }} />;
}
