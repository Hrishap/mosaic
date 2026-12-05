import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type Hooks = {
  __project: { getState(): { setFixed(v: boolean): void } };
  __shell: { getState(): { openMenu(m: object): void; setSpace(id: string): void; open(app: string): void } };
  __history: { getState(): { record(e: object): string } };
};

for (const scene of ["", "?scene=light"]) {
  test(`test state is reported truthfully ${scene || "(dark)"}`, async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${scene}`);
    await page.waitForFunction(() => "__project" in window);
    const code = page.getByTestId("win-code");
    const log = page.getByRole("log", { name: "Terminal output" });
    const run = async (page: Page, cmd: string) => {
      const input = page.getByRole("textbox", { name: "Terminal command" });
      await input.fill(cmd);
      await input.press("Enter");
    };
    const clean = async () => expect((await new AxeBuilder({ page }).include("[data-testid=win-code]").analyze()).violations).toEqual([]);

    await expect(page.getByText("Development · saved 14:12 · 2 tests failing")).toBeVisible();
    await page.evaluate(() => (window as unknown as Hooks).__project.getState().setFixed(true));
    await expect(page.getByText("Development · saved 14:12 · test edited, not yet run")).toBeVisible();
    await expect(page.getByRole("button", { name: /pulse\.test\.ts fixed · run the tests to confirm/ })).toBeVisible();
    await expect(code.getByText("4 changed")).toBeVisible();
    await expect(code.getByText("The test was edited. It has not been run yet.")).toBeVisible();
    await expect(code.getByRole("img", { name: "modified" })).toHaveCount(4);
    await run(page, "git status");
    await expect(log).toContainText("modified: tests/pulse.test.ts");

    await run(page, "npm test");
    await expect(log).toContainText("48 passed");
    await expect(page.getByText("Development · saved 14:12 · 48 tests passed")).toBeVisible();
    await expect(page.getByRole("button", { name: /pulse\.test\.ts fixed · 48 tests passed/ })).toBeVisible();
    await expect(code.getByText("The tests have run: 48 passed.")).toBeVisible();
    await expect(code.getByText("48 passed", { exact: true })).toBeVisible();
    await expect(code.getByText(/not (been|yet) run/)).toHaveCount(0);
    await code.getByRole("button", { name: "Go to line" }).click();
    await clean();

    await page.evaluate(() => (window as unknown as Hooks).__history.getState().record({ cat: "AI", title: "Edited pulse.test.ts", detail: "tests", before: "/v1", after: "/v2", can: true, why: "Undo restores the line.", data: { kind: "fix" } }));
    await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Action History" }).click();
    const history = page.getByTestId("win-ledger");
    await history.getByRole("button", { name: "Undo this action" }).click();
    await expect(history.getByRole("alertdialog")).toContainText("Line 18 of pulse.test.ts expects /v1 again.");
    await history.getByRole("button", { name: "Confirm undo" }).click();
    await expect(page.getByText("Development · saved 14:12 · 2 tests failing")).toBeVisible();
    expect(problems).toEqual([]);
  });
}

const boot = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${scene}`);
  await page.waitForFunction(() => "__shell" in window);
};
const dialog = (page: Page) => page.getByRole("dialog", { name: "Universal search" });
const field = (page: Page) => page.getByRole("textbox", { name: "Search files, apps, notes, screenshots and workspaces" });
const codeTitle = (page: Page) => page.getByTestId("win-code").getByRole("button", { name: /window: use Alt/ });
const focusIn = (page: Page, testid: string) => page.evaluate((id) => !!document.activeElement?.closest(`[data-testid=${id}]`), testid);
const tabTo = async (page: Page, name: RegExp) => {
  const at = () => page.evaluate(() => document.activeElement?.textContent ?? "");
  for (let i = 0; i < 20 && !name.test(await at()); i++) await page.keyboard.press("Tab");
  expect(await at()).toMatch(name);
};
const openSearch = async (page: Page, query: string) => {
  await codeTitle(page).focus();
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(query);
};

test("search by keyboard: Ctrl K, pick a result, Open shows that file in Code", async ({ page }) => {
  await boot(page);
  await openSearch(page, "pulse test");
  await expect(dialog(page).getByRole("status")).toHaveText("1 result");
  await tabTo(page, /pulse\.test\.ts/);
  const preview = dialog(page).getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("~/Projects/devpulse/tests/pulse.test.ts");
  await expect(preview).toContainText("Line 18 still expects the /v1 path.");
  await tabTo(page, /^Open$/);
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("win-code").getByRole("tab", { name: "pulse.test.ts" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => focusIn(page, "win-code")).toBe(true);
});

test("search: one Tab stop for results with arrows, kinds filter, empty states and Ctrl K closes", async ({ page }) => {
  await boot(page);
  await openSearch(page, "");
  await expect(dialog(page).getByRole("status")).toHaveText("Close to what you are doing in DevPulse");
  await expect(dialog(page).getByRole("region", { name: "Preview" })).toContainText("Used with DevPulse recently");
  await expect(dialog(page).getByRole("region", { name: "Preview" })).toContainText("Related to DevPulse work");
  await expect(dialog(page)).toContainText("Simulated: searches sample data only. Nothing leaves this computer.");
  const rows = dialog(page).getByRole("group", { name: /^Results/ }).getByRole("button");
  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(1)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("End");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(rows.first()).toBeFocused();
  await expect(dialog(page).getByRole("group", { name: /^Results/ }).locator("button[tabindex='0']")).toHaveCount(1);
  const notes = dialog(page).getByRole("group", { name: "Kinds" }).getByRole("button", { name: /^Notes/ });
  await notes.click();
  await expect(notes).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(3);
  await field(page).fill("zzzz");
  await expect(dialog(page)).toContainText("Nothing found");
  await expect(dialog(page)).toContainText("Try fewer words or another kind. Folders you have not granted are not searched.");
  await dialog(page).getByRole("button", { name: "Search in Memory with filters" }).click();
  await expect(page.locator("[data-toast]")).toContainText("Not built yet (Phase 4)");
  await field(page).focus();
  await page.keyboard.press("Control+k");
  await expect(dialog(page)).toHaveCount(0);
  await expect(codeTitle(page)).toBeFocused();
});

test("search: Esc in the field closes and focus returns to the origin", async ({ page }) => {
  await boot(page);
  await openSearch(page, "pulse");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(codeTitle(page)).toBeFocused();
});

test("search: Terminal and Notes keep Ctrl K", async ({ page }) => {
  await boot(page);
  await page.getByRole("textbox", { name: "Terminal command" }).focus();
  await page.keyboard.press("Control+k");
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().open("notes"));
  await page.getByTestId("win-notes").getByRole("textbox").focus();
  await page.keyboard.press("Control+k");
  await expect(dialog(page)).toHaveCount(0);
});

test("search: results follow the session while the panel is open", async ({ page }) => {
  await boot(page);
  await openSearch(page, "pulse test");
  const preview = dialog(page).getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("/v1/repos/r1/pulse");
  await page.evaluate(() => (window as unknown as Hooks).__project.getState().setFixed(true));
  await expect(preview).toContainText("/v2/repos/r1/pulse");
  await expect(preview).not.toContainText("Line 18 still expects the /v1 path.");
});

test("search: double-click opens; a workspace result opens Spaces", async ({ page }) => {
  await boot(page);
  await openSearch(page, "terminal");
  await dialog(page).getByRole("button", { name: /^Terminal/ }).dblclick();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => focusIn(page, "win-term")).toBe(true);
  await codeTitle(page).focus();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("thesis");
  await tabTo(page, /^Open$/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Spaces" })).toBeVisible();
});

test("search: Spine and desktop menu open it", async ({ page }) => {
  await boot(page);
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Search · Ctrl K" }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().openMenu({ kind: "desk", x: 700, y: 380 }));
  await page.getByRole("menuitem", { name: /^Search/ }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Applications" }).click();
  await expect(page.getByRole("textbox", { name: "Find an application" })).toBeFocused();
  await page.keyboard.press("Control+k"); // from another layer's field
  await expect(field(page)).toBeFocused();
});

for (const [from, other] of [["dev", "reel"], ["reel", "dev"]]) {
  test(`Show in Files lands in Downloads with the item selected, only in ${from}`, async ({ page }) => {
    await boot(page);
    await page.evaluate(([a, b]) => {
      const st = (window as unknown as Hooks).__shell.getState;
      for (const id of [b, a]) {
        st().setSpace(id);
        st().open("files");
      }
    }, [from, other]);
    const files = page.getByTestId("win-files");
    await files.getByRole("button", { name: /window: use Alt/ }).focus();
    await page.keyboard.press("Control+k");
    await page.keyboard.type("login");
    await tabTo(page, /^Show in Files$/);
    await page.keyboard.press("Enter");
    await expect(files.getByRole("heading", { name: "Downloads" })).toBeVisible();
    await expect(files.getByRole("option", { name: /login-flow-v3\.png/ })).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => focusIn(page, "win-files")).toBe(true);
    await expect(page.getByTestId(`away-${other}-files`).locator("h2")).toHaveText("Home");
  });
}

test("?scene=search: panel over a blurred desktop, sharp Spine, windows unmoved", async ({ page }) => {
  const settled = () => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  await boot(page);
  await settled();
  const before = await page.getByTestId("win-code").boundingBox();
  await boot(page, "?scene=search");
  await expect(field(page)).toBeFocused();
  const desktop = page.getByTestId("desktop");
  await expect(desktop).toHaveCSS("filter", "blur(24px)");
  await expect(page.getByRole("navigation", { name: "Spine" })).toHaveCSS("filter", "none");
  const panel = dialog(page).getByTestId("panel");
  await expect.poll(async () => panel.boundingBox()).toMatchObject({ x: 330, y: 44, width: 880 });
  expect((await panel.boundingBox())!.height).toBeLessThanOrEqual(812);
  await settled();
  expect(await page.getByTestId("win-code").boundingBox()).toEqual(before);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(desktop).toHaveCSS("filter", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(desktop).toHaveCSS("filter", "blur(24px)");
  for (const attr of ["motion", "transparency"]) {
    await page.evaluate((a) => (document.documentElement.dataset[a] = "off"), attr);
    await expect(desktop).toHaveCSS("filter", "none");
    await page.evaluate((a) => delete document.documentElement.dataset[a], attr);
  }
});

for (const theme of ["dark", "light"]) {
  test(`axe: search panel clean (${theme})`, async ({ page }) => {
    await boot(page, "?scene=search");
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await expect(field(page)).toBeFocused();
    await page.waitForTimeout(400); // the layer fade would skew contrast
    for (const q of ["", "pulse test", "zzzz"]) {
      await field(page).fill(q);
      expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
    }
    await page.screenshot({ path: `test-results/search-${theme}-none.png` });
    await field(page).fill("");
    await page.screenshot({ path: `test-results/search-${theme}.png` });
  });
}
