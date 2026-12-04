import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  (page as Page & { problems: string[] }).problems = problems;
  await page.setViewportSize({ width: 1440, height: 900 });
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([]);
});

const spine = (page: Page) => page.getByRole("navigation", { name: "Spine" });
const launchBtn = (page: Page) => spine(page).getByRole("button", { name: "Applications" });
const launcher = (page: Page) => page.getByRole("dialog", { name: "Applications" });
const field = (page: Page) => page.getByRole("textbox", { name: "Find an application" });

async function openDesktop(page: Page, query = "") {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => "__shell" in window);
  await expect(page.getByTestId("win-code")).toBeVisible();
}
async function openLauncher(page: Page) {
  await openDesktop(page);
  await launchBtn(page).click();
  await expect(field(page)).toBeFocused();
}

test("launcher: the Spine button opens it; typing, Tab and Enter open an app and close the layer", async ({ page }) => {
  await openLauncher(page);
  await page.keyboard.type("files");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(launcher(page)).toHaveCount(0);
  await expect(page.getByTestId("win-files")).toBeVisible();
  await expect(page.getByTestId("win-files").locator("[data-wintab] button").first()).toBeFocused();
});

test("launcher: Esc in the field closes it and focus returns to the Spine button", async ({ page }) => {
  await openLauncher(page);
  await page.keyboard.press("Escape");
  await expect(launcher(page)).toHaveCount(0);
  await expect(launchBtn(page)).toBeFocused();
});

test("launcher: Esc returns focus to where it came from; the scene falls back to the Spine button", async ({ page }) => {
  await openDesktop(page, "?scene=launcher");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(launchBtn(page)).toBeFocused();
});

test("launcher: Tab is trapped and no desktop shortcut or menu fires behind it", async ({ page }) => {
  await openLauncher(page);
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
  }
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await field(page).focus();
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
  await page.mouse.click(1200, 400, { button: "right" }); // the dimmed desktop
  await expect(page.getByRole("menu")).toHaveCount(0);
  await launchBtn(page).focus(); // outside the trap: still no window menu
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(launcher(page)).toHaveCount(0);
});

test("launcher: the dimmed desktop closes it; the Spine stays usable by pointer", async ({ page }) => {
  await openLauncher(page);
  await page.mouse.click(1200, 400);
  await expect(launcher(page)).toHaveCount(0);
  await launchBtn(page).click();
  await spine(page).getByRole("button", { name: /^Terminal/ }).click();
  await expect(launcher(page)).toHaveCount(0);
  await expect(page.getByTestId("win-term").locator("[data-wintab] button").first()).toBeFocused();
});

test("launcher: no match says so; Software Center is not built yet", async ({ page }) => {
  await openLauncher(page);
  await page.keyboard.type("zzz");
  await expect(launcher(page).getByText("No installed application matches. Press Esc to close.")).toBeVisible();
  await launcher(page).getByRole("button", { name: /Software Center/ }).click();
  await expect(page.locator("[data-toast]")).toContainText("Not built yet (Phase 4)");
  await page.getByRole("button", { name: "Dismiss" }).click(); // the toast sits above the layer
  await expect(launcher(page)).toBeVisible();
});

test("spine and hint no longer advertise shortcuts that do not exist", async ({ page }) => {
  await openDesktop(page);
  await expect(page.getByText(/Ctrl (K|Space|Alt)/)).toHaveCount(0);
  await expect(spine(page).getByRole("button", { name: /Ctrl/ })).toHaveCount(0);
});

for (const theme of ["dark", "light"] as const) {
  test(`launcher ${theme}: axe 0 violations`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDesktop(page, "?scene=launcher");
    await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(launcher(page)).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}
