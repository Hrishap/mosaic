import { expect, test, type Locator, type Page } from "@playwright/test";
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

type Hooks = {
  __shell: { getState(): { open(a: string): void; focus(a: string): void } };
  __scheduler: { manual(): void; step(ms: number): void };
};
const shell = (page: Page, action: "open" | "focus", app: string) =>
  page.evaluate(([a, v]) => (window as unknown as Hooks).__shell.getState()[a as "open"](v), [action, app] as const);
const history = (page: Page) => page.getByTestId("win-ledger");
const entry = (page: Page, title: string) => history(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: new RegExp(title) });
const item = (page: Page, id: string) => store(page).locator(`[data-app="${id}"]`);

test("uninstall asks first, closes the window and says it is final in History", async ({ page }) => {
  await open(page, "storeInstalled");
  await item(page, "vlc").getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("win-x-vlc")).toBeVisible();
  await shell(page, "focus", "store");
  await expect(store(page).getByText("6 applications and packages · 1 running")).toBeVisible();
  await item(page, "vlc").getByRole("button", { name: "Uninstall" }).click();
  const sheet = page.getByRole("alertdialog", { name: "Uninstall VLC?" });
  await expect(sheet).toContainText("It is running and will be closed.");
  await sheet.getByRole("button", { name: "Uninstall" }).click();
  await expect(page.getByTestId("win-x-vlc")).toHaveCount(0);
  await expect(item(page, "vlc")).toHaveCount(0);
  await expect(store(page).locator("[data-view]")).toBeFocused();
  await shell(page, "open", "ledger");
  await expect(entry(page, "Uninstalled VLC")).toContainText("Final");
});

test("a running app can be closed from Installed without losing focus", async ({ page }) => {
  await open(page, "storeInstalled");
  await item(page, "vlc").getByRole("button", { name: "Open" }).click();
  await shell(page, "focus", "store");
  await item(page, "vlc").getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("win-x-vlc")).toHaveCount(0);
  await expect(store(page).locator("[data-view]")).toBeFocused();
  await store(page).getByRole("button", { name: "Running", exact: true }).click();
  await expect(store(page).getByText("Nothing from this list is running.", { exact: false })).toBeVisible();
  await store(page).getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByTestId("win-settings")).toBeVisible();
});

test("updates: GIMP fails once then succeeds; kernel asks for a restart behind a sheet", async ({ page }) => {
  await open(page, "storeUpdates");
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  const step = async (n: number) => {
    for (let i = 0; i < n; i++) await page.evaluate(() => (window as unknown as Hooks).__scheduler.step(260));
  };
  const all = store(page).getByRole("button", { name: "Update all" });
  await all.click();
  await expect(all).toBeDisabled();
  await expect(store(page).locator("[data-view]")).toBeFocused();
  // The announced text is the phase; the percentage sits outside the live region.
  await step(1);
  await expect(item(page, "vlc").getByRole("status")).toHaveText("Downloading");
  await step(40);
  await expect(item(page, "gimp").getByRole("alert")).toContainText("did not match its checksum");
  await item(page, "gimp").getByRole("button", { name: "Retry GIMP" }).click();
  await expect(item(page, "gimp").getByRole("button", { name: "Cancel GIMP" })).toBeFocused();
  await step(40);
  await expect(item(page, "gimp")).toHaveCount(0);
  await expect(store(page).locator("[data-view]")).toBeFocused();
  await expect(store(page).getByText("Everything in this demo is up to date.")).toBeVisible();
  await expect(store(page).getByText("Restart needed to finish")).toBeVisible();
  const restart = store(page).getByRole("button", { name: "Restart…" });
  await restart.click();
  const sheet = page.getByRole("alertdialog", { name: "Restart to finish updating?" });
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(restart).toBeFocused();
  await expect(store(page)).toBeVisible();
});

test("an update that ends in the background does not raise Software Center", async ({ page }) => {
  await open(page, "storeUpdates");
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  await item(page, "vlc").getByRole("button", { name: "Update VLC" }).click();
  await shell(page, "open", "files");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  for (let i = 0; i < 40; i++) await page.evaluate(() => (window as unknown as Hooks).__scheduler.step(260));
  await expect(item(page, "vlc")).toHaveCount(0);
  await expect(page.getByTestId("win-files").locator("[data-wintab]")).toHaveAttribute("data-active", "true");
});

test("a permission switch shows its state in words and is undone from History", async ({ page }) => {
  await open(page, "storePerms");
  const network = store(page).getByRole("switch", { name: "Network access" });
  await expect(network).toHaveText("Allowed");
  await network.click();
  await expect(network).toHaveText("Blocked");
  await expect(store(page).getByRole("button", { name: /^Firefox/ })).toContainText("1 blocked");
  await shell(page, "open", "ledger");
  await entry(page, "Blocked network for Firefox").click();
  await history(page).getByRole("button", { name: "Undo this action" }).click();
  await history(page).getByRole("alertdialog", { name: "Confirm undo" }).getByRole("button", { name: "Confirm undo" }).click();
  await expect(network).toHaveText("Allowed");
});

test("disabling Flathub disables its updates; reset demo data asks first and restores", async ({ page }) => {
  await open(page, "storeSources");
  const flathub = store(page).getByRole("switch", { name: "Flathub source" });
  await expect(flathub).toHaveText("Enabled");
  await flathub.click();
  await expect(flathub).toHaveText("Disabled");
  await expect(store(page).getByText("its applications cannot be installed or updated here.", { exact: false })).toBeVisible();
  await store(page).getByRole("button", { name: /^Updates/ }).click();
  await expect(item(page, "vlc").getByRole("button", { name: "Update VLC" })).toBeDisabled();
  await expect(item(page, "vlc")).toContainText("Its source is disabled");
  await store(page).getByRole("button", { name: "Sources" }).click();
  const reset = store(page).getByRole("button", { name: "Reset demo data…" });
  await reset.click();
  const sheet = page.getByRole("alertdialog", { name: "Reset Software Center?" });
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(flathub).toHaveText("Disabled");
  await expect(reset).toBeFocused();
  await reset.click();
  await sheet.getByRole("button", { name: "Reset demo data" }).click();
  await expect(flathub).toHaveText("Enabled");
});

for (const scene of ["store", "storeDetail", "storeInstall", "storeInstalled", "storeUpdates", "storePerms", "storeSources"])
  for (const theme of ["dark", "light"])
    test(`axe: ${scene}, ${theme}`, async ({ page }) => {
      const problems: string[] = [];
      page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
      page.on("pageerror", (e) => problems.push(e.message));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, scene);
      await expect(store(page).getByText(/Demo: sample catalog/)).toBeVisible();
      if (scene === "storeInstall") await expect(page.getByRole("alertdialog", { name: "Install Obsidian?" })).toBeVisible();
      await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(problems).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${scene}-${theme}.png` });
    });

test("a pinned app stays on the Spine and its button reopens it", async ({ page }) => {
  await open(page, "storeInstalled");
  const spine = page.getByRole("navigation", { name: "Spine" });
  await item(page, "vlc").getByRole("button", { name: "Pin Spine: VLC", exact: true }).click();
  const tile = spine.locator('[data-spine-app="x-vlc"]');
  await expect(tile).toHaveAccessibleName("VLC · pinned");
  await tile.click();
  await expect(page.getByTestId("win-x-vlc")).toBeVisible();
  await expect(tile).toHaveAccessibleName("VLC · active");
  await shell(page, "focus", "store");
  await item(page, "vlc").getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("win-x-vlc")).toHaveCount(0);
  await tile.click();
  await expect(page.getByTestId("win-x-vlc")).toBeVisible();
});

test("the launcher lists installed apps and opens or searches Software Center", async ({ page }) => {
  await open(page, "desktop");
  const spine = page.getByRole("navigation", { name: "Spine" });
  const launcher = page.getByRole("dialog", { name: "Applications" });
  await spine.getByRole("button", { name: "Applications" }).click();
  await expect(launcher.getByRole("button", { name: /^VLC/ })).toBeVisible();
  await launcher.getByRole("button", { name: /^Software Center Discover/ }).click();
  await expect(store(page)).toBeVisible();
  await expect(launcher).toHaveCount(0);
  await spine.getByRole("button", { name: "Applications" }).click();
  await launcher.getByRole("textbox").fill("photo");
  await launcher.getByRole("button", { name: "Search Software Center for “photo”" }).click();
  await expect(store(page).getByRole("textbox", { name: "Search applications" })).toHaveValue("photo");
});

test("Settings, Software opens Software Center", async ({ page }) => {
  await open(page, "desktop");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("win-settings").getByRole("button", { name: /^Software/ }).click();
  await page.getByTestId("win-settings").getByRole("button", { name: "Open Software Center" }).click();
  await expect(store(page)).toBeVisible();
});

test("keyboard only: Spine, Applications, Software Center, search, install, confirm, open", async ({ page }) => {
  await open(page, "desktop");
  const tabTo = async (target: Locator) => {
    await expect(target).toBeVisible();
    for (let i = 0; i < 150 && !(await target.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(target).toBeFocused();
    expect(await target.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe("none");
  };
  const enter = async (target: Locator) => {
    await tabTo(target);
    await page.keyboard.press("Enter");
  };
  await enter(page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Applications" }));
  await enter(page.getByRole("dialog", { name: "Applications" }).getByRole("button", { name: /^Software Center Discover/ }));
  await tabTo(store(page).getByRole("textbox", { name: "Search applications" }));
  await page.keyboard.type("Obsidian");
  await enter(store(page).getByRole("button", { name: /^Obsidian/ }));
  await enter(store(page).getByRole("button", { name: "Install", exact: true }));
  const sheet = page.getByRole("alertdialog", { name: "Install Obsidian?" });
  await expect(sheet.getByRole("button", { name: "Cancel" })).toBeFocused();
  await enter(sheet.getByRole("button", { name: "Confirm install (simulated)" }));
  await expect(store(page).getByRole("button", { name: "Open" })).toBeVisible({ timeout: 15_000 });
  await enter(store(page).getByRole("button", { name: "Open" }));
  await expect(page.getByTestId("win-x-obsidian")).toBeVisible();
});

for (const mode of ["effects on", "reduce motion", "OS reduced motion", "reduce transparency"] as const)
  test(`storeUpdates with a job running, ${mode}`, async ({ page }) => {
    const prefs = { v: 1, motion: mode === "reduce motion" ? "off" : "on", transparency: mode === "reduce transparency" ? "off" : "on" };
    await page.addInitScript((p) => localStorage.setItem("mosaic.system.v1", p), JSON.stringify(prefs));
    if (mode === "OS reduced motion") await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "storeUpdates");
    await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
    await item(page, "vlc").getByRole("button", { name: "Update VLC" }).click();
    await page.evaluate(() => (window as unknown as Hooks).__scheduler.step(260));
    const bar = item(page, "vlc").getByRole("progressbar");
    await expect(bar).toBeVisible();
    await expect(item(page, "vlc").getByRole("status")).toHaveText("Downloading"); // the state is in words
    const calm = mode === "reduce motion" || mode === "OS reduced motion";
    const slide = await bar.locator("div").evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration));
    expect(slide > 0).toBe(!calm);
    if (calm) await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
    // docs/03 section 4: the 48 px ambient shadow goes with either Reduce setting.
    const body = store(page).locator('[data-active="true"]:not([data-wintab])');
    if (mode === "effects on") await expect(body).toHaveCSS("box-shadow", /48px/);
    else await expect(body).not.toHaveCSS("box-shadow", /48px/);
  });

type Soft = { __software: { getState(): { openStore(p?: object): void; jobs: object; apps: Record<string, unknown> } } };
const openAt = (page: Page, patch: object) => page.evaluate((p) => (window as unknown as Soft).__software.getState().openStore(p), patch);
// No scene: the desktop loads and saves the person's own data.
const home = async (page: Page) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForFunction(() => "__software" in window);
};

test("a reload during a job leaves nothing installed and no job", async ({ page }) => {
  await home(page);
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  await openAt(page, { app: "obsidian" });
  await store(page).getByRole("button", { name: "Install", exact: true }).click();
  await page.getByRole("button", { name: "Confirm install (simulated)" }).click();
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.step(260));
  await expect(store(page).getByRole("progressbar")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("mosaic.software.v1"))).not.toBeNull();
  await page.reload();
  await page.waitForFunction(() => "__software" in window);
  await openAt(page, { app: "obsidian" });
  await expect(store(page).getByRole("button", { name: "Install", exact: true })).toBeVisible();
  await expect(store(page).getByRole("progressbar")).toHaveCount(0);
  expect(await page.evaluate(() => {
    const s = (window as unknown as Soft).__software.getState();
    return { jobs: s.jobs, obsidian: "obsidian" in s.apps };
  })).toEqual({ jobs: {}, obsidian: false });
});

test("unreadable saved data still loads the sample apps", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.addInitScript(() => localStorage.setItem("mosaic.software.v1", "{"));
  await home(page);
  await openAt(page, { tab: "installed" });
  await expect(item(page, "vlc")).toBeVisible();
  expect(problems).toEqual([]);
});

for (const theme of ["dark", "light"])
  test(`the preview thumbnail focus ring sits outside the art and reaches 3:1, ${theme}`, async ({ page }) => {
    await open(page, "storeDetail");
    await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await store(page).getByRole("button", { name: "Back" }).focus();
    await page.keyboard.press("Tab");
    const thumb = store(page).getByRole("button", { name: "Preview 1" });
    await expect(thumb).toBeFocused();
    const ring = await thumb.evaluate((e) => {
      const lum = (c: string) => {
        const [r, g, b] = c.match(/\d+/g)!.slice(0, 3).map((v) => (+v / 255 <= 0.04045 ? +v / 255 / 12.92 : ((+v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      let behind = e.parentElement!;
      while (getComputedStyle(behind).backgroundColor === "rgba(0, 0, 0, 0)") behind = behind.parentElement!;
      const s = getComputedStyle(e);
      const [lo, hi] = [lum(s.outlineColor), lum(getComputedStyle(behind).backgroundColor)].sort((a, b) => a - b);
      return { style: s.outlineStyle, offset: parseFloat(s.outlineOffset), ratio: (hi + 0.05) / (lo + 0.05) };
    });
    expect(ring.style).toBe("solid");
    expect(ring.offset).toBeGreaterThan(3); // clear of the 3 px "chosen" ring
    expect(ring.ratio).toBeGreaterThanOrEqual(3);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/thumb-focus-${theme}.png` });
  });

test("pin buttons name their app, pinned or not, in Installed and on the app page", async ({ page }) => {
  await open(page, "storeInstalled");
  const flip = async (scope: Locator, off: string, on: string) => {
    await scope.getByRole("button", { name: off, exact: true }).click();
    await scope.getByRole("button", { name: on, exact: true }).click();
    await expect(scope.getByRole("button", { name: off, exact: true })).toBeVisible();
  };
  await flip(item(page, "vlc"), "Pin Spine: VLC", "Unpin Spine: VLC");
  await flip(item(page, "vlc"), "Pin launcher: VLC", "Unpin launcher: VLC");
  await item(page, "vlc").getByRole("button", { name: "Details of VLC" }).click();
  await flip(store(page), "Pin to Spine: VLC", "Unpin from Spine: VLC");
  await flip(store(page), "Pin to launcher: VLC", "Unpin from launcher: VLC");
});
