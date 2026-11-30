import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, parsePrefs, serializePrefs, type Prefs } from "./engine";

describe("preferences engine", () => {
  it("returns defaults for null, bad JSON and wrong version", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("{bad")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"v":2,"theme":"light"}')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("null")).toEqual(DEFAULT_PREFS);
  });

  it("falls back per field on invalid values", () => {
    const raw = '{"v":1,"theme":"light","motion":"maybe","transparency":7,"scale":120}';
    expect(parsePrefs(raw)).toEqual({ ...DEFAULT_PREFS, theme: "light" });
  });

  it("round-trips", () => {
    const p: Prefs = { theme: "light", motion: "off", transparency: "off", scale: 125 };
    expect(parsePrefs(serializePrefs(p))).toEqual(p);
    expect(JSON.parse(serializePrefs(p)).v).toBe(1);
  });
});
