import { expect, test, type Page } from "@playwright/test";

type Modes = { getState(): Record<string, (...a: unknown[]) => unknown> & { run: { state: string; at: number } | null; active: string | null } };
type Hooks = { __modes: Modes; __shell: { getState(): { layer: string | null; sets: Record<string, { app: string; min: boolean }[]> } }; __scheduler: { manual(): void; step(ms: number): void } };
const open = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__modes" in window);
};
const run = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__modes.getState().run);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("mosaic.modes.v1"));

test("the review changes nothing: Escape, the backdrop and Cancel close it without applying", async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets));
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().review("study"));
  const dialog = page.getByRole("dialog", { name: "Review mode changes" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Simulated");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().review("study"));
  await page.getByRole("button", { name: "Close Review mode changes" }).click({ position: { x: 6, y: 6 } });
  await expect(dialog).toBeHidden();
  expect(await run(page)).toBeNull();
  expect(await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets))).toBe(before);
  expect(await stored(page)).toBeNull();
});

test("Ctrl Alt M opens the switcher and Escape closes it without applying", async ({ page }) => {
  await open(page);
  await page.locator("main").click({ position: { x: 700, y: 400 } });
  await page.keyboard.press("Control+Alt+m");
  await expect(page.getByRole("dialog", { name: "Switch mode" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Switch mode" })).toBeHidden();
  expect(await run(page)).toBeNull();
});

test("a blocked row opens its target and closes the review; nothing is substituted", async ({ page }) => {
  await open(page);
  await page.waitForFunction(() => "__software" in window);
  await page.evaluate(() => {
    const w = window as unknown as { __software: { getState(): { uninstall(id: string): void } }; __modes: Modes };
    w.__software.getState().uninstall("libreoffice");
    w.__modes.getState().review("study", { layout: "writing" });
  });
  const dialog = page.getByRole("dialog", { name: "Review mode changes" });
  await expect(dialog).toContainText("LibreOffice is not installed");
  await expect(dialog.getByRole("checkbox", { name: /Open LibreOffice/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open in Software Center" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("win-store")).toBeVisible();
  expect(await run(page)).toBeNull();
});
