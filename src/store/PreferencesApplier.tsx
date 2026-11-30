"use client";

import { usePreferences } from "./preferences";

// Importing the store applies stored prefs to <html>; this makes every route do so.
export function PreferencesApplier() {
  usePreferences();
  return null;
}
