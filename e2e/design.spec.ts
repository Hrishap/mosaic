import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const KEY = "mosaic.system.v1";
const stored = (theme: string) => JSON.stringify({ v: 1, theme, motion: "on", transparency: "on", scale: 100 });

// Any console error or uncaught exception fails the test (covers hydration warnings).
test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  (page as Page & { problems: string[] }).problems = problems;
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([]);
});

const html = (page: Page) => page.locator("html");
const transition = (page: Page) =>
  page.getByRole("button", { name: "Primary", exact: true }).first().evaluate((el) => getComputedStyle(el).transitionDuration);

test("loads with the simulated label", async ({ page }) => {
  await page.goto("/design");
  await expect(page.getByText("Simulated prototype: design gallery")).toBeVisible();
});

test("stored light theme loads without hydration errors", async ({ page }) => {
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, stored("light")]);
  await page.goto("/design");
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("button", { name: "Light theme" })).toHaveAttribute("aria-pressed", "true");
});

test("theme choice survives reload", async ({ page }) => {
  await page.goto("/design");
  await page.getByRole("button", { name: "Light theme" }).click();
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-theme", "light");
});

for (const theme of ["Dark", "Light"]) {
  test(`axe: no violations in ${theme}`, async ({ page }) => {
    await page.goto("/design");
    await page.getByRole("button", { name: `${theme} theme` }).click();
    await expect(html(page)).toHaveAttribute("data-theme", theme.toLowerCase());
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

test("reduced motion: OS setting and toggle zero the transition", async ({ page }) => {
  await page.goto("/design");
  expect(await transition(page)).not.toBe("0s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await transition(page)).toBe("0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: "Reduce motion" }).click();
  await expect(html(page)).toHaveAttribute("data-motion", "off");
  expect(await transition(page)).toBe("0s");
});

test("reduce transparency toggle", async ({ page }) => {
  await page.goto("/design");
  const t = page.getByRole("button", { name: "Reduce transparency" });
  await t.click();
  await expect(html(page)).toHaveAttribute("data-transparency", "off");
  await expect(t).toHaveAttribute("aria-pressed", "true");
});

test("keyboard: every focused button shows a focus outline", async ({ page }) => {
  await page.goto("/design");
  const count = await page.locator('main button:enabled:not([tabindex="-1"])').count();
  expect(count).toBeGreaterThan(15); // roving tabindex: unselected tabs are skipped by Tab
  const seen = new Set<number>();
  for (let i = 0; i < count + 6; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el.tagName !== "BUTTON") return null;
      const s = getComputedStyle(el);
      return { id: [...document.querySelectorAll("main button")].indexOf(el as HTMLButtonElement), style: s.outlineStyle, width: parseFloat(s.outlineWidth), tab: el.getAttribute("role") === "tab" };
    });
    if (!r) continue;
    seen.add(r.id);
    expect(r.style).not.toBe("none");
    expect(r.width).toBeGreaterThanOrEqual(2);
  }
  expect(seen.size).toBe(count);
});

test("home page applies stored preferences", async ({ page }) => {
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, stored("light")]);
  await page.goto("/");
  await expect(html(page)).toHaveAttribute("data-theme", "light");
});
