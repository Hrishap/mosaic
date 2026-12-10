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
  await expect(hub.getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
});

test("connecting Codex asks for workspace access, and declining shares nothing", async ({ page }) => {
  await open(page, "agentconnect");
  const hub = hubOf(page);
  await hub.getByRole("button", { name: "Connect with OpenAI" }).click();
  await expect(hub.getByRole("status")).toContainText("MOSAIC cannot see your password, key or token");
  await hub.getByRole("button", { name: "Simulate: approved" }).click();
  const sheet = page.getByRole("alertdialog", { name: "Let Codex work in DevPulse?" });
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await expect(sheet).toContainText("simulated");
  await expect(sheet).toContainText("Edits files inside the project.");
  await expect(sheet).not.toContainText("worktree");
  await sheet.getByRole("button", { name: "Don’t allow" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(hub.getByRole("button", { name: /^Send content to OpenAI: Off/ })).toBeVisible();
});

test("a failed connection can be retried or put back", async ({ page }) => {
  await open(page, "agentconnect");
  const hub = hubOf(page);
  await hub.getByRole("button", { name: "Connect with OpenAI" }).click();
  await hub.getByRole("button", { name: "Simulate: connection fails" }).click();
  await expect(hub.getByRole("alert")).toContainText("Connection failed (simulated)");
  await expect(hub.getByRole("button", { name: "Try again" })).toBeVisible();
  await hub.getByRole("button", { name: "Back to not authenticated" }).click();
  await expect(hub.getByRole("button", { name: "Connect with OpenAI" })).toBeVisible();
});

test("no page of the hub has a password field", async ({ page }) => {
  await open(page, "hub");
  for (const view of ["home", "add", "detail", "prefs", "rooms"]) {
    await page.evaluate((v) => (window as unknown as { __agents: { getState(): { show(p: string, d: string): void } } }).__agents.getState().show(v, "custom"), view);
    await expect(hubOf(page).locator("h1")).toBeVisible();
    await expect(page.locator("input[type=password]")).toHaveCount(0);
  }
});

test("the sample access notification opens the sheet and Escape answers nothing", async ({ page }) => {
  await open(page, "notify");
  await page.locator('[data-note="ag-folder"]').getByRole("button", { name: "Review request" }).click();
  const sheet = page.getByRole("alertdialog", { name: "Let Claude Code work in DevPulse?" });
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await expect(hubOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  const resolved = await page.evaluate(() => (window as unknown as { __notify: { getState(): { list: { id: string; resolved?: string }[] } } }).__notify.getState().list.find((n) => n.id === "ag-folder")!.resolved ?? null);
  expect(resolved).toBeNull();
});

test("a sheet is not answerable while the screen is locked, and waits", async ({ page }) => {
  await open(page, "notify");
  await page.locator('[data-note="ag-folder"]').getByRole("button", { name: "Review request" }).click();
  const sheet = page.getByRole("alertdialog", { name: "Let Claude Code work in DevPulse?" });
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Control+Alt+l");
  await expect(sheet).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { __session: { setState(s: { phase: string }): void } }).__session.setState({ phase: "desktop" }));
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
});

test("a secret in a custom command is refused", async ({ page }) => {
  const hub = hubOf(page);
  await open(page);
  await page.getByRole("button", { name: "Agent Hub", exact: true }).click();
  await hub.getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name: "Add agent" }).click();
  await hub.getByRole("button", { name: "Choose Custom Agent" }).click();
  await hub.getByLabel("Agent name").fill("x");
  await hub.getByLabel("Start command").fill("x token=1");
  await hub.getByRole("button", { name: "Add this program" }).click();
  await expect(hub.getByRole("alert")).toContainText("Leave keys and passwords out");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("token=1");
});
