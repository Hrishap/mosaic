import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

type Hooks = { __memory: { getState(): { show(): void } }; __scheduler: { manual(): void; step(ms: number): void } };
const open = async (page: Page, scene: string) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__memory" in window);
};
const memory = (page: Page) => page.getByTestId("win-memory");
const row = (page: Page, path: string) => memory(page).locator(`[data-source="${path}"]`);
const manual = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
const step = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as Hooks).__scheduler.step(n), ms);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("mosaic.memory.v1"));

test("an added folder is scanned until it is up to date, and a scene writes nothing", async ({ page }) => {
  await open(page, "memorySources");
  await manual(page);
  await memory(page).getByRole("button", { name: "Add folder" }).click();
  await memory(page).getByRole("button", { name: "~/Research" }).click();
  await expect(row(page, "~/Research")).toContainText("Scanning files");
  await step(page, 1300 * 10);
  await expect(row(page, "~/Research")).toContainText("Up to date");
  expect(await stored(page)).toBeNull();
});

test("the person's own folders are kept across a reload", async ({ page }) => {
  await open(page, "");
  await page.evaluate(() => (window as unknown as Hooks).__memory.getState().show());
  await memory(page).getByRole("button", { name: "Indexed sources" }).click();
  await memory(page).getByRole("button", { name: "Add folder" }).click();
  await memory(page).getByRole("button", { name: "~/Research" }).click();
  expect(await stored(page)).toContain("~/Research");
  await page.reload();
  await page.waitForFunction(() => "__memory" in window);
  await page.evaluate(() => (window as unknown as Hooks).__memory.getState().show());
  await memory(page).getByRole("button", { name: "Indexed sources" }).click();
  await expect(row(page, "~/Research")).toBeVisible();
});

test("a refused path says why in an alert and adds nothing", async ({ page }) => {
  await open(page, "memorySources");
  await memory(page).getByRole("button", { name: "Add folder" }).click();
  const input = memory(page).getByRole("textbox", { name: "Folder path to add" });
  await input.fill("~/.ssh");
  await input.press("Enter");
  await expect(memory(page).getByRole("alert")).toHaveText("That location holds credentials. It is excluded by default and cannot be added.");
  await expect(row(page, "~/.ssh")).toHaveCount(0);
});

test("removing a folder asks first; Keep it changes nothing", async ({ page }) => {
  await open(page, "memorySources");
  const ask = memory(page).getByRole("alertdialog", { name: "Remove folder from Memory" });
  const remove = memory(page).getByRole("button", { name: "Remove from indexing ~/Projects" });
  await remove.click();
  await expect(ask.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(remove).toBeFocused();
  await remove.click();
  await ask.getByRole("button", { name: "Keep it" }).click();
  await expect(row(page, "~/Projects")).toContainText("1,284 items indexed");
  await remove.click();
  await ask.getByRole("button", { name: "Remove from index" }).click();
  await expect(row(page, "~/Projects")).toHaveCount(0);
});

test("deleting the index asks first; Cancel changes nothing", async ({ page }) => {
  await open(page, "memoryPrivacy");
  const ask = memory(page).getByRole("alertdialog", { name: "Delete memory index" });
  const del = memory(page).getByRole("button", { name: "Delete memory index" });
  await del.click();
  await expect(ask).toContainText("cannot be restored");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  await expect(del).toBeFocused();
  await expect(memory(page)).toContainText("184 MB of 2 GB");
  await del.click();
  await ask.getByRole("button", { name: "Delete memory index" }).click();
  await expect(memory(page).getByRole("alert")).toContainText("The memory index is deleted");
  await expect(memory(page)).toContainText("0 MB of 2 GB");
});

for (const [button, title, fix] of [
  ["Search service down", "The search service is not responding", "Restart service"],
  ["Damaged index", "The memory index is damaged", "Rebuild index"],
  ["Storage full", "Not enough space for the index", "Free space"],
])
  test(`problem state: ${button}`, async ({ page }) => {
    await open(page, "memoryPrivacy");
    await memory(page).getByRole("button", { name: button }).click();
    const banner = memory(page).getByRole("alert");
    await expect(banner).toContainText(title);
    await banner.getByRole("button", { name: fix }).click();
    await expect(memory(page).getByText(title)).toHaveCount(0);
  });

test("activity filters, and a retried failure is logged", async ({ page }) => {
  await open(page, "memoryActivity");
  await memory(page).getByRole("button", { name: "Failed 2" }).click();
  await expect(memory(page).locator("[data-activity]")).toHaveCount(2);
  await memory(page).getByRole("button", { name: "Retry slides-week9.pdf" }).click();
  await expect(memory(page).locator("[data-activity]")).toHaveCount(3);
  await expect(memory(page)).toContainText("the file is still damaged");
});

for (const scene of ["memory", "memorySources", "memorySearch", "memoryAsk", "memoryContext", "memoryCollections", "memoryActivity", "memoryPrivacy", "memoryDelete", "memoryEmpty"])
  test(`scene ${scene} opens Memory`, async ({ page }) => {
    await open(page, scene);
    await expect(memory(page)).toContainText("simulated index");
  });

for (const theme of ["dark", "light"])
  for (const scene of ["memory", "memorySources", "memoryActivity", "memoryDelete", "memoryEmpty"])
    test(`axe: ${scene}, ${theme}`, async ({ page }) => {
      await open(page, scene);
      await expect(memory(page)).toContainText("simulated index");
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      expect((await new AxeBuilder({ page }).include('[data-testid="win-memory"]').analyze()).violations).toEqual([]);
    });
