import { expect, type Page } from "@playwright/test";

const KEY = "mosaic.system.v1";

// Opens a scene with reduced motion and transparency in the given theme.
export async function openReduced(page: Page, scene: string, theme: "dark" | "light") {
  await page.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    [KEY, JSON.stringify({ v: 1, theme, motion: "off", transparency: "off", scale: 100 })],
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?scene=${scene}`);
  await page.waitForFunction(() => "__shell" in window);
  // The "light" scene forces light; override so every scene is checked in both themes.
  await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  // Committed and settled: the Spine, a dialog, or a startup/sign-in screen is on screen, then two frames.
  await expect(
    page.locator('nav[aria-label=Spine], [role=dialog], [role=alertdialog], [data-testid^="session-"]:not([data-testid=session-gate])').first(),
  ).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

// Collects console errors and uncaught page errors.
export function trackProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}
