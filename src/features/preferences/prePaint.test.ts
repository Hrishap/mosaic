import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, serializePrefs } from "./engine";
import { PRE_PAINT_THEME } from "./prePaint";

function run(stored: string | null | Error, pathname = "/", search = "") {
  const dataset: { theme?: string } = {};
  const localStorage = {
    getItem: (k: string) => {
      if (stored instanceof Error) throw stored;
      return k === "mosaic.system.v1" ? stored : null;
    },
  };
  new Function("document", "localStorage", "location", PRE_PAINT_THEME)({ documentElement: { dataset } }, localStorage, { pathname, search });
  return dataset.theme;
}
const light = serializePrefs({ ...DEFAULT_PREFS, theme: "light" });
const dark = serializePrefs(DEFAULT_PREFS);

describe("pre-paint theme script", () => {
  it("applies a stored theme", () => {
    expect(run(light)).toBe("light");
    expect(run(dark)).toBe("dark");
  });
  it("falls back to dark on missing, malformed, wrong-version, bogus or blocked storage", () => {
    for (const s of [null, "{bad", "null", '{"v":2,"theme":"light"}', '{"v":1,"theme":"x\\" onload="}', new Error("denied")]) {
      expect(run(s)).toBe("dark");
    }
  });
  it("honours ?scene=light on the desktop only, with the same rules as sceneFromSearch", () => {
    expect(run(dark, "/", "?scene=light")).toBe("light");
    expect(run(new Error("denied"), "/", "?scene=light")).toBe("light");
    expect(run(dark, "/design", "?scene=light")).toBe("dark");
    expect(run(dark, "/", "?scene=light&scene=light")).toBe("dark");
    expect(run(light, "/", "?scene=work")).toBe("light");
  });
});
