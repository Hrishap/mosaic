import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { SCENE_IDS } from "../src/shell/scenes";
import { blurred, infiniteAnimations, openReduced, trackProblems, unringed } from "./helpers/sweep";

test.use({ viewport: { width: 1440, height: 900 } });

for (const id of SCENE_IDS) {
  for (const theme of ["dark", "light"] as const) {
    test(`axe: ${id} ${theme}`, async ({ page }) => {
      const problems = trackProblems(page);
      await openReduced(page, id, theme);
      expect(problems).toEqual([]);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
      expect(problems).toEqual([]); // late async errors
    });
  }
}

for (const id of SCENE_IDS) {
  for (const theme of ["dark", "light"] as const) {
    test(`reduce: ${id} ${theme}`, async ({ page }) => {
      await openReduced(page, id, theme);
      expect(await infiniteAnimations(page), "infinite animations").toEqual([]);
      expect(await blurred(page), "blurred").toEqual([]);
    });
  }
}

for (const id of SCENE_IDS) {
  for (const theme of ["dark", "light"] as const) {
    test(`focus rings: ${id} ${theme}`, async ({ page }) => {
      await openReduced(page, id, theme);
      expect(await unringed(page), "elements without a focus ring").toEqual([]);
    });
  }
}

// Manual run (AXE_INCOMPLETE=1): prints axe "incomplete" color-contrast nodes per scene and theme. Never asserts.
if (process.env.AXE_INCOMPLETE) {
  for (const theme of ["dark", "light"] as const) {
    test(`axe incomplete contrast: ${theme}`, async ({ page }) => {
      test.setTimeout(1_800_000);
      for (const id of SCENE_IDS) {
        await openReduced(page, id, theme);
        const { incomplete } = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
        const targets = incomplete.flatMap((r) => r.nodes.filter((n) => n.target.length === 1 && /overlap|obscured|gradient|image/.test(n.any[0]?.message ?? "")).map((n) => String(n.target[0])));
        // Ratio of text colour to the nearest opaque ancestor background (ignores opacity; approximate).
        const low = await page.evaluate((sels) => {
          const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
          const rgba = (v: string) => { c.clearRect(0, 0, 1, 1); c.fillStyle = "#000"; c.fillStyle = v; c.fillRect(0, 0, 1, 1); return Array.from(c.getImageData(0, 0, 1, 1).data); };
          const lum = ([r, g, b]: number[]) => [r, g, b].map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0);
          const out: string[] = [];
          for (const sel of sels) {
            const el = document.querySelector(sel); if (!el) continue;
            let bg = [0, 0, 0, 0];
            for (let e: Element | null = el; e && bg[3] < 255; e = e.parentElement) { const b = rgba(getComputedStyle(e).backgroundColor); if (b[3] === 255) bg = b; else if (b[3] > 0 && bg[3] === 0) bg = b; }
            const fg = rgba(getComputedStyle(el).color);
            const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
            const ratio = (l1 + 0.05) / (l2 + 0.05);
            if (ratio < 4.5) out.push(`${sel} ${ratio.toFixed(2)}`);
          }
          return out;
        }, [...new Set(targets)]);
        for (const l of low) console.log(`LOWCONTRAST ${theme} ${id} ${l}`);
        console.log(`INCOMPLETE-COUNT ${theme} ${id} ${incomplete.reduce((a, r) => a + r.nodes.length, 0)} checked ${targets.length}`);
      }
    });
  }
}

// Proof that the sweep lands on real scene content, not a pre-scene page.
const PROOF: [string, (page: Page) => Locator][] = [
  ["boot", (p) => p.getByTestId("session-boot")],
  ["lock", (p) => p.getByTestId("session-lock")],
  ["login", (p) => p.getByTestId("session-login")],
  ["welcome", (p) => p.getByTestId("session-setup")],
  ["launcher", (p) => p.getByRole("dialog")],
  ["command", (p) => p.getByRole("dialog").getByText("Your approval", { exact: true })],
  ["store", (p) => p.getByTestId("win-store")],
  ["memory", (p) => p.getByTestId("win-memory")],
  ["roomdesk", (p) => p.getByTestId("win-room")],
  ["roomdesk", (p) => p.getByTestId("win-roomrev")],
  ["roomdesk", (p) => p.getByTestId("win-code")],
  ["roomdesk", (p) => p.getByTestId("win-term")],
  ["approval", (p) => p.getByRole("alertdialog")],
];
test("sweep reaches the scene", async ({ page }) => {
  for (const [id, el] of PROOF) {
    await openReduced(page, id, "dark");
    await expect(el(page), id).toBeVisible();
  }
});

test("unknown scene falls back to work", async ({ page }) => {
  const problems = trackProblems(page);
  await page.goto("/?scene=nope");
  await page.waitForFunction(() => "__shell" in window);
  await expect(page.getByTestId("win-code")).toBeVisible();
  expect(problems).toEqual([]);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  expect(problems).toEqual([]);
});
