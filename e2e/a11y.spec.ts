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
