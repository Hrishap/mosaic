import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__agents" in window);
};
const hubOf = (page: Page) => page.getByTestId("win-hub");

test("the Spine opens Agent Hub with agents grouped by state", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Agent Hub", exact: true }).click();
  const hub = hubOf(page);
  for (const h of ["Connected", "Installed, needs sign-in", "Available"]) await expect(hub.getByRole("heading", { name: h })).toBeVisible();
  await expect(hub).toContainText("simulated");
  await hub.getByRole("button", { name: "Set as default Gemini CLI" }).click();
  await expect(hub.getByTestId("default-agent")).toHaveText("Gemini CLI");
});

test("starting a session says it is not built yet", async ({ page }) => {
  await open(page, "hub");
  await hubOf(page).getByRole("button", { name: "New session" }).click();
  await expect(page.locator("[data-toast]")).toContainText("Not built yet (Phase 5b)");
});

test("add agent lists four providers and opens one", async ({ page }) => {
  await open(page, "hub");
  const hub = hubOf(page);
  await hub.getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name: "Add agent" }).click();
  await expect(hub.getByRole("button", { name: /^Choose / })).toHaveCount(4);
  await hub.getByRole("button", { name: "Choose Codex" }).click();
  await expect(hub.getByRole("heading", { name: "Codex" })).toBeVisible();
});
