import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const open = async (page: Page, scene = "work") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?scene=${scene}`);
  await page.waitForFunction(() => "__notify" in window);
};
const centre = (page: Page) => page.getByRole("dialog", { name: "Notification Center" });
const clock = (page: Page) => page.getByRole("button", { name: /unread notifications/ });
const note = (page: Page, id: string) => page.locator(`[data-note="${id}"]`);
const deliver = (page: Page, spec: object) => page.evaluate((s) => (window as unknown as { __notify: { getState(): { deliver(s: object): string } } }).__notify.getState().deliver(s), spec);

test("notify scene: the Spine badge matches the list; Esc closes and focus returns to the clock", async ({ page }) => {
  await open(page, "notify");
  await expect(centre(page)).toBeVisible();
  await expect(centre(page)).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "9 unread" })).toBeVisible();
  await expect(page.getByTestId("spine-badge")).toHaveText("9");
  await page.keyboard.press("Escape");
  await expect(centre(page)).toHaveCount(0);
  await expect(clock(page)).toBeFocused();
});

test("banner scene: two banners; the approval says so in words; Hide removes one; nothing took focus", async ({ page }) => {
  await open(page, "banner");
  const host = page.getByLabel("Banners");
  await expect(host.getByRole("status")).toHaveCount(2);
  await expect(host.getByText("Agent Hub · Approval")).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement?.closest('[aria-label="Banners"]'))).toBe(false);
  await host.getByRole("button", { name: /^Hide banner: Claude Code/ }).click();
  await expect(host.getByRole("status")).toHaveCount(1);
});

test("Ctrl+Alt+N toggles; Mark all read, Clear all keeps the approvals, Restore brings the rest back", async ({ page }) => {
  await open(page);
  await clock(page).focus();
  await page.keyboard.press("Control+Alt+n");
  await expect(centre(page)).toBeVisible();
  await centre(page).getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByRole("status").filter({ hasText: "All read" })).toBeVisible();
  await centre(page).getByRole("button", { name: "Clear all" }).click();
  await expect(centre(page).getByText(/cleared · unanswered approvals were kept/)).toBeVisible();
  await expect(note(page, "ag-folder")).toBeVisible();
  await expect(note(page, "ai-plan")).toBeVisible();
  await expect(note(page, "dl-invoice")).toHaveCount(0);
  await centre(page).getByRole("button", { name: "Restore" }).click();
  await expect(note(page, "dl-invoice")).toBeAttached();
  await page.keyboard.press("Control+Alt+n");
  await expect(centre(page)).toHaveCount(0);
});

test("an unanswered approval has no Dismiss and no Snooze; an info note has both", async ({ page }) => {
  await open(page, "notify");
  await expect(note(page, "ag-folder").getByRole("button", { name: /Dismiss|Snooze/ })).toHaveCount(0);
  await expect(note(page, "ag-folder").getByRole("button", { name: "Review request" })).toBeVisible();
  await expect(note(page, "cal-review").getByRole("button", { name: "Snooze" })).toBeVisible();
});

test("snooze moves a note to Snoozed; Show now brings it back", async ({ page }) => {
  await open(page, "notify");
  await page.evaluate(() => (window as unknown as { __notify: { getState(): { group(k: string, o: boolean): void } } }).__notify.getState().group("a-downloads", true));
  await note(page, "dl-invoice").getByRole("button", { name: "Snooze" }).click();
  await note(page, "dl-invoice").getByRole("button", { name: "1 hour" }).click();
  await expect(note(page, "dl-invoice")).toHaveCount(0);
  const z = centre(page).getByLabel("Snoozed");
  await expect(z).toContainText("Until 15:20 (demo clock)");
  await z.getByRole("button", { name: "Show now" }).click();
  await expect(note(page, "dl-invoice")).toBeAttached();
});

test("opening a note marks it read and leads to its app, or says which phase builds it", async ({ page }) => {
  await open(page, "notify");
  await note(page, "term-tests").getByRole("button", { name: "Open terminal" }).click();
  await expect(centre(page)).toHaveCount(0);
  await expect(page.getByTestId("win-term")).toBeVisible();
  await open(page, "notify");
  await note(page, "ag-folder").getByRole("button", { name: "Review request" }).click();
  await expect(page.getByRole("alertdialog", { name: "Let Claude Code work in DevPulse?" })).toBeVisible();
});

test("noteprefs: banners off shows no banner; previews off hides the text", async ({ page }) => {
  await open(page, "noteprefs");
  const prefs = centre(page);
  await prefs.getByRole("switch", { name: "Banners" }).click();
  await deliver(page, { app: "terminal", title: "Quiet one", body: "b" });
  await expect(page.getByLabel("Banners").getByRole("status")).toHaveCount(0);
  await prefs.getByRole("switch", { name: "Banners" }).click();
  await prefs.getByRole("switch", { name: "Show previews" }).click();
  await prefs.getByRole("button", { name: "Back to list" }).click();
  await expect(centre(page).getByText("Preview hidden. Select to read.").first()).toBeVisible();
});

test("noteempty and noteexpanded", async ({ page }) => {
  await open(page, "noteempty");
  await expect(centre(page).getByText("Nothing waiting.")).toBeVisible();
  await open(page, "noteexpanded");
  await expect(note(page, "term-tests").getByText(/tests\/pulse\.test\.ts:18/)).toBeVisible();
});

test("Settings, Notifications row, opens the notification settings", async ({ page }) => {
  await open(page, "settings");
  await page.getByTestId("win-settings").getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: /^Notifications/ }).click();
  await page.getByRole("button", { name: "Open Notifications" }).click();
  await expect(centre(page).getByRole("group", { name: "Settings sections" })).toBeVisible();
});

const quick = (page: Page) => page.getByRole("dialog", { name: "Quick settings" });
const status = (page: Page) => page.getByRole("button", { name: /^System status/ });

test("quick scene: tiles are switches that say their state in words", async ({ page }) => {
  await open(page, "quick");
  await expect(quick(page).getByRole("switch", { name: "Wi-Fi" })).toBeChecked();
  await expect(quick(page).getByRole("switch", { name: "Wi-Fi" })).toHaveAccessibleDescription("Studio-5G");
  await expect(quick(page).getByRole("switch", { name: "VPN" })).toHaveAccessibleDescription("Off");
});

test("wifi flyout: a failing network says why; another connects", async ({ page }) => {
  await open(page, "wifi");
  await quick(page).getByRole("button", { name: "Connect to Cafe Guest" }).click();
  await expect(quick(page).getByRole("alert")).toContainText("sign-in page did not load");
  await quick(page).getByRole("button", { name: "Connect to Home-Fibre" }).click();
  await expect(quick(page).getByText("Connected · sample signal")).toBeVisible();
  await expect(quick(page).getByRole("alert")).toHaveCount(0);
});

test("Focus holds a normal note, shows in the Spine, and says how many on exit", async ({ page }) => {
  await open(page, "focus");
  await quick(page).getByRole("button", { name: "Start Deep Work" }).click();
  await expect(status(page)).toHaveAccessibleName(/Focus on/);
  await deliver(page, { app: "terminal", title: "Held one", body: "b" });
  await expect(page.getByLabel("Banners")).toHaveCount(0);
  await quick(page).getByRole("button", { name: "Exit Focus" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 notification was held" })).toBeVisible();
});

test("Ctrl+Alt+Q toggles; Esc closes and focus returns; brightness steps by 5", async ({ page }) => {
  await open(page);
  await status(page).focus();
  await page.keyboard.press("Control+Alt+q");
  await expect(quick(page)).toBeFocused();
  await quick(page).getByRole("slider", { name: "Brightness" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(quick(page).getByRole("button", { name: /Display details/ })).toHaveText("95%");
  await expect(page.getByTestId("screen")).toBeAttached();
  await quick(page).focus();
  await page.keyboard.press("Escape");
  await expect(quick(page)).toHaveCount(0);
  await expect(status(page)).toBeFocused();
});

for (const [scene, title] of [["bluetooth", "Bluetooth"], ["sound", "Sound"], ["display", "Display"]] as const) {
  test(`${scene} flyout opens and Back returns to Quick Settings`, async ({ page }) => {
    await open(page, scene);
    await expect(quick(page).getByText(title, { exact: true }).first()).toBeVisible();
    await quick(page).getByRole("button", { name: "Back to quick settings" }).click();
    await expect(quick(page).getByRole("switch", { name: "Airplane mode" })).toBeVisible();
    await expect(quick(page)).toBeFocused();
  });
}

type Win = { __session: { getState(): { lock(): void; unlock(): void; signOut(to: string): void; guest(): void } } };
const session = (page: Page, a: "lock" | "unlock" | "guest" | "signOut") => page.evaluate((k) => { const s = (window as unknown as Win).__session.getState(); if (k === "signOut") s.signOut("login"); else s[k](); }, a);
const locked = (page: Page) => page.getByRole("region", { name: "Notifications while locked" });

test("locknotes: full previews from the real list, no buttons on the notes, no key answers", async ({ page }) => {
  await open(page, "locknotes");
  await expect(locked(page)).toContainText("Claude Code requires permission");
  await expect(locked(page).getByRole("button")).toHaveText(["Hide for now"]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(locked(page)).toContainText("Unlock to review");
});

test("an approval that arrives while locked shows no banner; after unlock one banner and it still waits", async ({ page }) => {
  await open(page);
  await session(page, "lock");
  await expect(locked(page).getByRole("heading")).toHaveText("9 notifications");
  await deliver(page, { app: "agent", type: "approval", priority: "important", title: "Away ask", body: "b" });
  await expect(locked(page).getByRole("heading")).toHaveText("10 notifications");
  await expect(locked(page)).not.toContainText("Away ask"); // names only by default
  await expect(page.getByLabel("Banners")).toHaveCount(0);
  await session(page, "unlock");
  await expect(page.getByLabel("Banners").getByText("Away ask")).toBeVisible();
});

test("modeoffer: the card takes no focus; Use this profile sets the allow list; Esc dismisses", async ({ page }) => {
  await open(page, "modeoffer");
  const card = page.getByRole("alertdialog", { name: "Notification profile" });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement?.closest("[role=alertdialog]"))).toBe(false);
  await card.getByRole("button", { name: "Use this profile" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Developer notification profile in use" })).toBeVisible();
  await open(page, "modeoffer");
  await page.getByRole("button", { name: "Applications" }).focus();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
});

test("a guest sees an empty centre and the person's list returns", async ({ page }) => {
  await open(page);
  await session(page, "guest");
  await expect(page.getByTestId("spine-badge")).toHaveCount(0);
  await session(page, "signOut");
  await expect(locked(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Show" }).waitFor();
  expect(await page.evaluate(() => (window as unknown as { __notify: { getState(): { list: unknown[] } } }).__notify.getState().list.length)).toBeGreaterThan(10);
});

test("approving the organize plan answers its notification", async ({ page }) => {
  await open(page, "notify");
  await note(page, "ai-plan").getByRole("button", { name: "Review plan" }).click();
  await page.getByRole("button", { name: /^Approve/ }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __notify: { getState(): { list: { id: string; resolved?: string }[] } } }).__notify.getState().list.find((x) => x.id === "ai-plan")?.resolved)).toBe("Approved");
});

// Every 3b scene, both themes, effects on / app reduce motion / OS reduced motion: axe 0, no console errors, no animation when calm.
const SCENES = ["notify", "banner", "noteprefs", "quick", "wifi", "focus", "modeoffer", "noteempty", "noteexpanded", "locknotes", "bluetooth", "sound", "display"];
for (const scene of SCENES) {
  for (const theme of ["dark", "light"] as const) {
    for (const mode of ["effects on", "reduce motion", "OS reduced motion"] as const) {
      test(`sweep ${scene} ${theme}, ${mode}`, async ({ page }) => {
        const problems: string[] = [];
        page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
        page.on("pageerror", (e) => problems.push(String(e)));
        await page.addInitScript(([t, m]) => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, theme: t, motion: m === "reduce motion" ? "off" : "on" })), [theme, mode]);
        if (mode === "OS reduced motion") await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, scene);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await page.waitForTimeout(mode === "effects on" ? 500 : 0); // the panel's entry fade would be read as low contrast
        expect((await new AxeBuilder({ page }).analyze()).violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.html.replace(/class="[^"]*"/, "")}`))).toEqual([]);
        if (mode !== "effects on") await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
        expect(problems).toEqual([]);
        if (mode === "reduce motion" && theme === "dark" && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${scene}.png` });
      });
    }
  }
}

test("keyboard only: expand, snooze, open Quick Settings, Focus, a held note, lock and unlock", async ({ page }) => {
  await open(page);
  const press = async (name: string | RegExp, scope = page.locator("body")) => { await scope.getByRole("button", { name }).first().focus(); await page.keyboard.press("Enter"); };
  await clock(page).focus();
  await page.keyboard.press("Control+Alt+n");
  await expect(centre(page)).toBeFocused();
  const cal = note(page, "cal-review");
  await cal.locator("button[aria-expanded]").first().focus();
  await page.keyboard.press("Enter");
  await press("Snooze", cal);
  await press("1 hour", cal);
  await expect(centre(page).getByLabel("Snoozed")).toBeVisible();
  await page.keyboard.press("Control+Alt+q");
  await expect(quick(page)).toBeFocused();
  await press("Focus details", quick(page));
  await press(/^(Re)?[Ss]tart Deep Work$/, quick(page));
  await deliver(page, { app: "terminal", title: "Held by keyboard", body: "b" });
  await press("Exit Focus", quick(page));
  await expect(page.getByRole("status").filter({ hasText: "1 notification was held" })).toBeVisible();
  await page.keyboard.press("Control+Alt+l");
  await press("Unlock");
  await page.keyboard.type("demo");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("session-lock")).toHaveCount(0);
});
