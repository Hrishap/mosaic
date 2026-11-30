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
