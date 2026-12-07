export type Prefs = {
  theme: "dark" | "light";
  motion: "on" | "off";
  transparency: "on" | "off";
  scale: 90 | 100 | 110 | 125;
  wallpaper: "space" | "dev" | "study" | "reel";
  contrast: "off" | "on";
  snap: "on" | "off";
  ai: "local" | "cloud" | "off";
  night: "off" | "on";
  bright: number; // 30 to 100
  keyboard: "us" | "in" | "uk" | "dvorak";
  lockPreview: "hidden" | "names" | "full";
};

export const DEFAULT_PREFS: Prefs = { theme: "dark", motion: "on", transparency: "on", scale: 100, wallpaper: "space", contrast: "off", snap: "on", ai: "local", night: "off", bright: 100, keyboard: "us", lockPreview: "names" };

const OPTIONS: { [K in Exclude<keyof Prefs, "bright">]: readonly Prefs[K][] } = {
  theme: ["dark", "light"],
  motion: ["on", "off"],
  transparency: ["on", "off"],
  scale: [90, 100, 110, 125],
  wallpaper: ["space", "dev", "study", "reel"],
  contrast: ["off", "on"],
  snap: ["on", "off"],
  ai: ["local", "cloud", "off"],
  night: ["off", "on"],
  keyboard: ["us", "in", "uk", "dvorak"],
  lockPreview: ["hidden", "names", "full"],
};

/** Stored data is untrusted: bad JSON or version gives defaults; bad fields fall back one by one. */
export function parsePrefs(raw: string | null): Prefs {
  if (raw === null) return { ...DEFAULT_PREFS };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_PREFS };
  }
  if (typeof data !== "object" || data === null || (data as { v?: unknown }).v !== 1) {
    return { ...DEFAULT_PREFS };
  }
  const obj = data as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) {
    const v = obj[key];
    const ok = key === "bright" ? Number.isInteger(v) && (v as number) >= 30 && (v as number) <= 100 : (OPTIONS[key] as readonly unknown[]).includes(v);
    out[key] = ok ? v : DEFAULT_PREFS[key];
  }
  return out as Prefs; // every field validated above
}

export function serializePrefs(p: Prefs): string {
  return JSON.stringify({ v: 1, ...p });
}
