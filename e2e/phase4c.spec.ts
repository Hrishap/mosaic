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

const win = (page: Page) => page.getByTestId("win-modes");
const openModes = async (page: Page) => {
  await open(page);
  await page.getByRole("button", { name: "Modes", exact: true }).click();
  await expect(win(page)).toBeVisible();
};

test("the Modes window lists built-in and custom modes; a built-in mode cannot be deleted", async ({ page }) => {
  await openModes(page);
  await expect(win(page).getByRole("navigation", { name: "Modes" })).toContainText("Developer");
  await win(page).getByRole("button", { name: "Study", exact: true }).click();
  await expect(win(page).getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(win(page).getByRole("button", { name: "Reset to original" })).toBeVisible();
  await win(page).getByRole("button", { name: /Weekend Side Projects/ }).click();
  await expect(win(page).getByRole("button", { name: "Delete" })).toBeVisible();
});

test("deleting a custom mode asks first and says it cannot be restored", async ({ page }) => {
  await openModes(page);
  await win(page).getByRole("button", { name: /Weekend Side Projects/ }).click();
  await win(page).getByRole("button", { name: "Delete" }).click();
  const ask = win(page).getByRole("alertdialog", { name: "Delete mode" });
  await expect(ask).toContainText("cannot be restored");
  await ask.getByRole("button", { name: "Keep it" }).click();
  await expect(ask).toHaveCount(0);
  await expect(win(page).getByRole("navigation", { name: "Modes" })).toContainText("Weekend Side Projects");
  await win(page).getByRole("button", { name: "Delete" }).click();
  await ask.getByRole("button", { name: "Delete mode" }).click();
  await expect(win(page).getByRole("navigation", { name: "Modes" })).not.toContainText("Weekend Side Projects");
});

test("the builder cannot save an empty or duplicate name and says why", async ({ page }) => {
  await openModes(page);
  await win(page).getByRole("button", { name: "New custom mode" }).click();
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("Give the mode a name.");
  await win(page).getByLabel("Mode name").fill("study");
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("Another mode already uses that name.");
  await win(page).getByLabel("Mode name").fill("a".repeat(41));
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("40 characters");
  await win(page).getByLabel("Mode name").fill("Reading night");
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("Created Reading night.");
  await expect(win(page).getByRole("navigation", { name: "Modes" })).toContainText("Reading night");
  expect(await stored(page)).toContain("Reading night");
});

test("Suggestions: the toggle, Never and Allow again", async ({ page }) => {
  await openModes(page);
  await win(page).getByRole("button", { name: "Suggestions" }).click();
  const sw = win(page).getByRole("switch");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await sw.click();
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().hint("study"));
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().hintNever());
  await expect(win(page).getByRole("button", { name: /Allow again/ })).toBeVisible();
  await win(page).getByRole("button", { name: /Allow again/ }).click();
  await expect(win(page).getByText("Nothing is blocked.")).toBeVisible();
});

const hint = (page: Page, space: string) => page.evaluate((s) => (window as unknown as Hooks).__modes.getState().hint(s), space);
const card = (page: Page) => page.getByRole("status", { name: "Mode suggestion" });

test("a suggestion card appears, 'Switch' changes settings only, and 'Not now' hides it for that workspace", async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets));
  await hint(page, "study");
  await expect(card(page)).toContainText("Simulated");
  await card(page).getByRole("button", { name: "Not now" }).click();
  await expect(card(page)).toBeHidden();
  await hint(page, "study");
  await expect(card(page)).toBeHidden();
  await hint(page, "reel");
  await expect(card(page)).toBeVisible();
  await card(page).getByRole("button", { name: "Switch" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__modes.getState().active)).toBe("creator");
  expect(await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets))).toBe(before);
});

test("no suggestion card appears during Focus", async ({ page }) => {
  await open(page, "focus");
  await hint(page, "study");
  await expect(card(page)).toBeHidden();
});

test("'Never' stops that suggestion and Settings can restore it", async ({ page }) => {
  await open(page);
  await hint(page, "study");
  await card(page).getByRole("button", { name: /Never/ }).click();
  await hint(page, "study");
  await expect(card(page)).toBeHidden();
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().restoreHint("study"));
  await hint(page, "study");
  await expect(card(page)).toBeVisible();
});

const SCENES: [string, (p: Page) => ReturnType<Page["getByText"]>][] = [
  ["modes", (p) => p.getByTestId("win-modes")],
  ["modeBuilder", (p) => p.getByRole("heading", { name: "New mode" })],
  ["modeSuggestions", (p) => p.getByTestId("win-modes").getByRole("switch")],
  ["modeReview", (p) => p.getByRole("dialog", { name: "Review mode changes" })],
  ["modeSwitcher", (p) => p.getByRole("dialog", { name: "Switch mode" })],
  ["modeSuggest", (p) => p.getByRole("status", { name: "Mode suggestion" })],
  ["modeMeeting", (p) => p.getByRole("status", { name: "Meeting privacy" })],
];
for (const [scene, probe] of SCENES) {
  test(`scene ${scene} shows its state and saves nothing`, async ({ page }) => {
    await open(page, scene);
    await expect(probe(page).first()).toBeVisible();
    expect(await stored(page)).toBeNull();
  });
}
