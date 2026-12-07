import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const open = async (page: Page, scene: string) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?scene=${scene}`);
  await page.waitForFunction(() => "__software" in window);
};
const store = (page: Page) => page.getByTestId("win-store");

test("install is reviewed first; Cancel installs nothing; confirm installs and can be opened", async ({ page }) => {
  await open(page, "storeInstall");
  const sheet = page.getByRole("alertdialog", { name: "Install Obsidian?" });
  const cancel = sheet.getByRole("button", { name: "Cancel" });
  const confirm = sheet.getByRole("button", { name: "Confirm install (simulated)" });
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(sheet.getByRole("group", { name: "Requested permissions" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(store(page)).toBeVisible();
  const install = store(page).getByRole("button", { name: "Install", exact: true });
  await install.click();
  await cancel.click();
  await expect(install).toBeFocused();
  await install.click();
  await confirm.click();
  await expect(store(page).getByRole("progressbar")).toBeVisible();
  await expect(store(page).getByRole("button", { name: "Open" })).toBeVisible({ timeout: 15_000 });
  await store(page).getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("win-x-obsidian")).toBeVisible();
});

test("uninstall is reviewed first; Escape keeps the app and gives focus back; confirm removes it", async ({ page }) => {
  await open(page, "store");
  await page.evaluate(() => (window as unknown as { __software: { getState(): { show(p: object): void } } }).__software.getState().show({ app: "firefox" }));
  const uninstall = store(page).getByRole("button", { name: "Uninstall", exact: true });
  const sheet = page.getByRole("alertdialog", { name: "Uninstall Firefox?" });
  await uninstall.click();
  await expect(sheet.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(store(page).getByRole("button", { name: "Open application" })).toBeVisible();
  await expect(uninstall).toBeFocused();
  await uninstall.click();
  await sheet.getByRole("button", { name: "Uninstall" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(store(page).locator("[data-view]")).toBeFocused();
  await expect(store(page).getByRole("button", { name: "Install", exact: true })).toBeVisible();
});

test("search finds by task and says when nothing matches", async ({ page }) => {
  await open(page, "store");
  const field = store(page).getByRole("textbox", { name: "Search applications" });
  await field.fill("photo");
  await expect(store(page).getByRole("button", { name: /^GIMP/ })).toBeVisible();
  await field.fill("zzzz");
  await expect(store(page).getByText("Nothing matches")).toBeVisible();
  await store(page).getByRole("button", { name: "Clear search and filters" }).click();
  await expect(store(page).getByRole("heading", { name: "Browse by kind of work" })).toBeVisible();
});

test("a category opens from Discover and an app page from the category", async ({ page }) => {
  await open(page, "store");
  await store(page).getByRole("button", { name: /^Education/ }).click();
  await expect(store(page).getByRole("heading", { name: "Education" })).toBeVisible();
  const clean = async () => expect((await new AxeBuilder({ page }).include('[data-testid="win-store"]').analyze()).violations).toEqual([]);
  await clean();
  await store(page).getByRole("textbox").fill("a");
  await clean();
  await store(page).getByRole("textbox").fill("");
  await store(page).getByRole("button", { name: /^Anki/ }).click();
  await expect(store(page).getByText("net.ankiweb.Anki")).toBeVisible();
  await store(page).getByRole("button", { name: "Back" }).click();
  await expect(store(page).getByRole("heading", { name: "Education" })).toBeVisible();
});

for (const scene of ["store", "storeDetail", "storeInstall"])
  for (const theme of ["dark", "light"])
    test(`axe: ${scene}, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, scene);
      await expect(store(page).getByText(/Demo: sample catalog/)).toBeVisible();
      await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
      expect((await new AxeBuilder({ page }).include('[data-testid="win-store"]').analyze()).violations).toEqual([]);
    });
