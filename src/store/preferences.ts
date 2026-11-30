import { create } from "zustand";
import { DEFAULT_PREFS, parsePrefs, serializePrefs, type Prefs } from "../features/preferences/engine";

const KEY = "mosaic.system.v1";

type Store = Prefs & { set: (partial: Partial<Prefs>) => void };
type Storage_ = Pick<Storage, "getItem" | "setItem">;

function apply(p: Prefs) {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.dataset.theme = p.theme;
  el.dataset.motion = p.motion;
  el.dataset.transparency = p.transparency;
  el.style.setProperty("--ui-scale", String(p.scale / 100));
}

export function createPreferencesStore(storage?: Storage_) {
  let initial = DEFAULT_PREFS;
  try {
    initial = parsePrefs(storage?.getItem(KEY) ?? null);
  } catch {
    // storage blocked: keep defaults
  }
  const store = create<Store>()((setState, get) => ({
    ...initial,
    set: (partial) => {
      setState(partial);
      const { theme, motion, transparency, scale } = get();
      const next = { theme, motion, transparency, scale };
      apply(next);
      try {
        storage?.setItem(KEY, serializePrefs(next));
      } catch {
        // quota or blocked: preference still applies for this session
      }
    },
  }));
  apply(initial);
  return store;
}

function browserStorage(): Storage_ | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

export const usePreferences = createPreferencesStore(browserStorage());
