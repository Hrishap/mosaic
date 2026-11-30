import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const KEY = "mosaic.system.v1";

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  (page as Page & { problems: string[] }).problems = problems;
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([]);
});

const stage = (page: Page) => page.locator("[data-stage-scale]");
const scaleOf = async (page: Page) => Number(await stage(page).getAttribute("data-stage-scale"));

test("1440x900: stage is 1440x900 at scale 1", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(stage(page)).toHaveAttribute("data-stage-scale", "1");
  await expect(stage(page)).toBeVisible();
  const box = await stage(page).boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: 1440, height: 900 });
});

test("1000x700: stage shrinks to fit and is centred", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto("/");
  await expect(stage(page)).toHaveAttribute("data-stage-scale", /0\./);
  const s = await scaleOf(page);
  expect(s).toBeLessThan(1);
  const box = (await stage(page).boundingBox())!;
  expect(box.width).toBeCloseTo(1440 * s, 0);
  expect(box.x + box.width / 2).toBeCloseTo(500, 0);
  expect(box.y + box.height / 2).toBeCloseTo(350, 0);
  expect(box.x).toBeGreaterThanOrEqual(-0.5);
  expect(box.y).toBeGreaterThanOrEqual(-0.5);
});

test("2000x1200: stage scales up", async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 1200 });
  await page.goto("/");
  await expect(stage(page)).toHaveAttribute("data-stage-scale", /^1\./);
  expect(await scaleOf(page)).toBeGreaterThan(1);
});

test("800x600: small-screen message with guide link, no stage", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto("/");
  await expect(page.getByRole("link", { name: /guide/i })).toHaveAttribute("href", "/guide");
  await expect(stage(page)).toHaveCount(0);
});

test("scene=light overrides the theme without storing it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("scene=light survives other preference changes; a theme change clears it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=light");
  await page.getByRole("link", { name: "Design gallery" }).click(); // client-side: shell state persists
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Reduce motion" }).click();
  await expect(html).toHaveAttribute("data-motion", "off");
  await page.getByRole("button", { name: "Reduce transparency" }).click();
  await expect(html).toHaveAttribute("data-transparency", "off");
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Light theme" }).click();
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
});

test("scene=bogus renders the normal desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=bogus");
  await expect(page.getByRole("main", { name: "Desktop" })).toBeVisible();
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: no violations on / ${scene || "(dark)"}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/" + scene);
    await expect(page.getByRole("main", { name: "Desktop" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", scene ? "light" : "dark");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}
