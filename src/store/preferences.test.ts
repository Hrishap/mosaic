import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, serializePrefs, type Prefs } from "../features/preferences/engine";
import { createPreferencesStore } from "./preferences";

describe("preferences store", () => {
  it("does not throw when setItem throws", () => {
    const store = createPreferencesStore({
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(() => store.getState().set({ theme: "light" })).not.toThrow();
    expect(store.getState().theme).toBe("light");
    expect(() => store.getState().reset()).not.toThrow();
    expect(store.getState().theme).toBe("dark");
  });

  it("does not throw when getItem throws and uses defaults", () => {
    const store = createPreferencesStore({
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {},
      removeItem: () => {},
    });
    expect(store.getState().theme).toBe(DEFAULT_PREFS.theme);
  });

  it("loads stored prefs and persists changes under mosaic.system.v1", () => {
    const data = new Map<string, string>([
      ["mosaic.system.v1", serializePrefs({ ...DEFAULT_PREFS, scale: 110 })],
    ]);
    const store = createPreferencesStore({
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    });
    expect(store.getState().scale).toBe(110);
    store.getState().set({ motion: "off" });
    expect(JSON.parse(data.get("mosaic.system.v1")!)).toMatchObject({ v: 1, motion: "off", scale: 110 });
  });
});

describe("preferences store validation", () => {
  it("ignores invalid values and keeps the current ones", () => {
    const data = new Map<string, string>();
    const store = createPreferencesStore({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) });
    store.getState().set({ theme: "light", scale: 125 });
    store.getState().set({ theme: "bogus", scale: 7, motion: "off", set: undefined } as unknown as Partial<Prefs>);
    expect(store.getState()).toMatchObject({ theme: "light", scale: 125, motion: "off" });
    expect(typeof store.getState().set).toBe("function");
    expect(JSON.parse(data.get("mosaic.system.v1")!)).toEqual({ v: 1, ...DEFAULT_PREFS, theme: "light", motion: "off", scale: 125 });
    store.getState().set({ theme: undefined });
    expect(store.getState().theme).toBe("light");
  });
});

describe("preferences store 2c", () => {
  it("keeps every field across sets; reset removes the key and restores defaults", () => {
    const data = new Map<string, string>();
    const store = createPreferencesStore({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) });
    store.getState().set({ wallpaper: "reel" });
    store.getState().set({ ai: "off" });
    expect(store.getState()).toMatchObject({ wallpaper: "reel", ai: "off" });
    expect(JSON.parse(data.get("mosaic.system.v1")!)).toMatchObject({ wallpaper: "reel", ai: "off" });
    store.getState().reset();
    expect(data.has("mosaic.system.v1")).toBe(false);
    expect(store.getState()).toMatchObject(DEFAULT_PREFS);
  });
});
