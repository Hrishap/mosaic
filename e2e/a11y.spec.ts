import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { SCENE_IDS } from "../src/shell/scenes";
import { openReduced, trackProblems } from "./helpers/sweep";

test.use({ viewport: { width: 1440, height: 900 } });

for (const id of SCENE_IDS) {
  for (const theme of ["dark", "light"] as const) {
    test(`axe: ${id} ${theme}`, async ({ page }) => {
      const problems = trackProblems(page);
      await openReduced(page, id, theme);
      expect(problems).toEqual([]);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
    });
  }
}

test("unknown scene falls back to work", async ({ page }) => {
  const problems = trackProblems(page);
  await page.goto("/?scene=nope");
  await page.waitForFunction(() => "__shell" in window);
  await expect(page.getByTestId("win-code")).toBeVisible();
  expect(problems).toEqual([]);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});
