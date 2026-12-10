import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles/tokens.css", "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector + " {");
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2];
  return out;
}

const themes = {
  dark: block(':root, [data-theme="dark"]'),
  light: block('[data-theme="light"]'),
};

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const pairs: [string, string][] = [
  ["--tx", "--win"],
  ["--tx", "--spine"],
  ["--mu", "--win"],
  ["--mu", "--win2"],
  ["--mintx", "--win"],
  ["--ambx", "--win"],
  ["--red", "--win"],
  // Button.module.css label/background pairs (default, primary, amber, danger, each :hover)
  ["--tx", "--win3"],
  ["--tx", "--tab"],
  ["--on-mint", "--mint"],
  ["--hit", "--mintx"],
  ["--on-amb", "--amb"],
  ["--hit", "--ambx"],
  ["--hit", "--red"],
  // Spine, workspace numeral/name/subtitle, tooltips, toast
  ["--mu", "--spine"],
  ["--mintx", "--spine"],
  ["--ambx", "--spine"],
  ["--tx", "--spine"],
  ["--hit", "--hi"],
  ["--tx", "--win2"],
  ["--tx", "--ink"],
  ["--mu", "--ink"],
  ["--mintx", "--ink"],
  ["--ambx", "--ink"],
  // Code app syntax colours, line numbers, failing count (deferred from Phase 0)
  ["--kw", "--code"],
  ["--str", "--code"],
  ["--fn", "--code"],
  ["--tx", "--code"],
  ["--mu", "--code"],
  ["--ambx", "--win2"],
  // Files app: place counts on hover
  ["--mu", "--win3"],
  // Menu and toast: items (--tx/--win2), hover and focus fill (--tx/--win3, --mu/--win3). The destructive item is --red on
  // --win2 at rest and on --win when hovered or focused (--red on --win3 is 4.39 in dark). The focus bar is non-text.
  ["--red", "--win2"],
  // Agent Hub: connection words on the lead card and the Add cards (--win3, --win2).
  ["--mintx", "--win2"],
  ["--mintx", "--win3"],
  ["--ambx", "--win3"],
  // Arrange panel: title --tx/--win2, presets --tx/--win (hover --win3), descriptions --mu/--win (hover --win3), buttons
  // --tx/--win3, unavailable buttons --mu/--win3, notes --mu/--win2, Save layout --on-mint/--mint. All listed above; none is new.
  // Reader app: page text, byline, simulated label and diagram labels reuse --tx/--mu/--ambx on --win and the
  // --tx/--win3, --on-mint/--mint, --on-amb/--amb pairs above; --coral is only a non-text accent bar.
];

// Pairs that fail 4.5:1 today: tokens are not edited here (see README Open issues).
// Value is the exact ratio, rounded to 2 decimals; the test fails if it changes.
const KNOWN_FAILURES: Record<string, number> = {};

describe("text contrast >= 4.5:1", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const [fg, bg] of pairs) {
      const name = `${theme}: ${fg} on ${bg}`;
      const r = ratio(themes[theme][fg], themes[theme][bg]);
      if (name in KNOWN_FAILURES) {
        it(`KNOWN FAILURE ${name}`, () => {
          expect(r).toBeLessThan(4.5);
          expect(Number(r.toFixed(2))).toBe(KNOWN_FAILURES[name]);
        });
      } else {
        it(name, () => expect(r).toBeGreaterThanOrEqual(4.5));
      }
    }
  }
});

// Button pairs derived from Button.module.css itself, so CSS edits are tested.
const buttonCss = readFileSync("src/ui/Button.module.css", "utf8");
const rules = new Map<string, Record<string, string>>();
for (const m of buttonCss.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
  const decls: Record<string, string> = {};
  for (const d of m[2].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) decls[d[1]] = d[2].trim();
  rules.set(m[1].trim(), { ...rules.get(m[1].trim()), ...decls });
}
const token = (v?: string) => v?.match(/^var\((--[\w-]+)\)$/)?.[1];

describe("Button.module.css contrast (derived from the CSS)", () => {
  for (const variant of ["btn", "primary", "amber", "danger"]) {
    for (const hover of [false, true]) {
      // Cascade: base, variant, base:hover, variant:hover (hover rules win on specificity).
      const order = [".btn", `.${variant}`, ...(hover ? [".btn:hover", `.${variant}:hover`] : [])];
      const d = Object.assign({}, ...order.map((s) => rules.get(s) ?? {}));
      const fg = token(d.color)!;
      const bgRaw = token(d.background ?? d["background-color"]);
      const bg = bgRaw ?? "--win"; // transparent: sits on --win
      const label = `${variant === "btn" ? "default" : variant}${hover ? ":hover" : ""} ${fg} on ${bg}${bgRaw ? "" : " (transparent, surface --win)"}`;
      for (const theme of ["dark", "light"] as const) {
        it(`${theme}: ${label}`, () => {
          expect(fg).toBeTruthy();
          expect(ratio(themes[theme][fg], themes[theme][bg])).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

// Comment-free, comma-split parse of a CSS module: selector -> declarations.
function parse(src: string) {
  const out = new Map<string, Record<string, string>>();
  for (const m of src.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const decls: Record<string, string> = {};
    for (const d of m[2].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) decls[d[1]] = d[2].trim();
    for (const sel of m[1].split(",").map((s) => s.trim())) out.set(sel, { ...out.get(sel), ...decls });
  }
  return out;
}
const btn = parse(buttonCss);
const tab = parse(readFileSync("src/ui/Tab.module.css", "utf8"));
const cascade = (r: Map<string, Record<string, string>>, sels: string[]) =>
  Object.assign({}, ...sels.map((s) => r.get(s) ?? {})) as Record<string, string>;
const ringOf = (d: Record<string, string>) => token(d["outline-color"]) ?? token(d.outline?.replace(/^2px solid /, ""));

describe("selectors the contrast tests rely on exist", () => {
  const all = [".btn", ".btn:hover", ".btn:focus-visible"];
  for (const v of ["primary", "amber", "danger"]) all.push(`.${v}`, `.${v}:hover`);
  for (const s of all) it(`Button.module.css has ${s}`, () => expect(btn.has(s)).toBe(true));
});

// Focus ring (2px, inside the control) against the fill it sits on: WCAG 1.4.11 needs 3:1.
describe("focus ring contrast >= 3:1 (derived from the CSS)", () => {
  const cases: [string, string, string][] = [];
  for (const v of ["btn", "primary", "amber", "danger"]) {
    for (const hover of [false, true]) {
      const fill = cascade(btn, [".btn", `.${v}`, ...(hover ? [".btn:hover", `.${v}:hover`] : [])]);
      const ring = cascade(btn, [".btn:focus-visible", `.${v}:focus-visible`, ...(hover ? [`.${v}:hover:focus-visible`] : [])]);
      cases.push([`button ${v}${hover ? ":hover" : ""}`, ringOf(ring)!, token(fill.background ?? fill["background-color"]) ?? "--win"]);
    }
  }
  const inactive = cascade(tab, [".tab", ".tab:focus-visible"]);
  cases.push(["tab inactive", ringOf(inactive)!, token(inactive.background)!]);
  const active = cascade(tab, [".tab", ".active", ".tab:focus-visible", ".active:focus-visible"]);
  cases.push(["tab active", ringOf(active)!, token(active.background)!]);
  // Files: selected row is filled with --hi, so its ring is --hit (Files/App.module.css).
  cases.push(["files selected row", "--hit", "--hi"]);
  for (const [name, ring, fill] of cases) {
    for (const theme of ["dark", "light"] as const) {
      it(`${theme}: ${name} ring ${ring} on ${fill}`, () => {
        expect(ring).toBeTruthy();
        expect(ratio(themes[theme][ring], themes[theme][fill])).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("higher contrast text >= 4.5:1", () => {
  const selectors = {
    dark: 'html[data-contrast="on"], html[data-contrast="on"] [data-theme="dark"]',
    light: 'html[data-contrast="on"][data-theme="light"], html[data-contrast="on"] [data-theme="light"]',
  };
  for (const theme of ["dark", "light"] as const) {
    for (const bg of ["--win", "--win2", "--win3"]) {
      it(`${theme}: --mu on ${bg}`, () => {
        expect(css).toContain(selectors[theme] + " {");
        expect(ratio(block(selectors[theme])["--mu"], themes[theme][bg])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

// CSS cannot join the three Reduce conditions, so the copies are held together here.
describe("the three Reduce rules in tokens.css", () => {
  const copies = css
    .split("\n")
    .filter((l) => l.includes("--ai-fx:none"))
    .map((l) => [...l.matchAll(/(--ai-[\w-]+):\s*([^;}]+)/g)].map((m) => `${m[1]}:${m[2].trim()}`));
  it("declare the same --ai-* values", () => {
    expect(copies).toHaveLength(3);
    expect(copies[1]).toEqual(copies[0]);
    expect(copies[2]).toEqual(copies[0]);
  });
});

describe("Safe Space tab stripe", () => {
  const amb2 = css.match(/--amb2:\s*(#[0-9a-fA-F]{6})/)![1];
  for (const theme of ["dark", "light"] as const) {
    it(`${theme}: --on-amb on --amb2 is at least 4.5:1`, () => {
      expect(ratio(themes[theme]["--on-amb"], amb2)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
