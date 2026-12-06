import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

const KEY = "mosaic.system.v1";
type Hooks = { __shell: { getState(): { openMenu(m: object): void; say(a: string, b: string, c: string): void } } };

const boot = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${scene}`);
  await page.waitForFunction(() => "__shell" in window);
};
const spine = (page: Page) => page.getByRole("navigation", { name: "Spine" });
const spineSettings = (page: Page) => spine(page).getByRole("button", { name: "Settings", exact: true });
const settings = (page: Page) => page.getByTestId("win-settings");
const title = (page: Page) => settings(page).getByRole("button", { name: /window: use Alt/ });
const nav = (page: Page, name: string) => settings(page).getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: new RegExp(`^${name}`) });
const button = (page: Page, name: string) => settings(page).getByRole("button", { name, exact: true });
const press = async (page: Page, target: Locator) => {
  await target.focus();
  await page.keyboard.press("Enter");
};
const open = async (page: Page) => {
  await press(page, spineSettings(page));
  await expect(title(page)).toBeFocused();
};
const stored = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), KEY);
const html = (page: Page) => page.locator("html");

test("settings by keyboard from the Spine: Reduce transparency applies and survives a reload", async ({ page }) => {
  await boot(page);
  await spine(page).getByRole("button", { name: "Arrange windows" }).focus();
  await page.keyboard.press("Tab");
  await expect(spineSettings(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(spineSettings(page)).toHaveAttribute("aria-current", "true");
  await expect(spine(page).locator("[data-spine-app=settings]")).toHaveCount(1);
  await expect(settings(page)).toContainText("Simulated: these change this prototype only, saved in this browser.");
  const sw = settings(page).getByRole("switch", { name: "Reduce transparency" });
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(sw).toHaveText("Off");
  for (let i = 0; i < 40 && !(await sw.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(sw).toBeFocused();
  await page.keyboard.press("Space");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(sw).toHaveText("On");
  await expect(html(page)).toHaveAttribute("data-transparency", "off");
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-transparency", "off");
});

test("theme: picking a swatch drops a scene override", async ({ page }) => {
  await boot(page, "?scene=light");
  await open(page);
  await expect(button(page, "Light")).toHaveAttribute("aria-pressed", "true");
  await press(page, button(page, "Dark")); // the stored theme is already dark: only the override changes
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await expect(button(page, "Dark")).toHaveAttribute("aria-pressed", "true");
});

test("wallpaper and scale apply; the window frame does not grow; reload logs no error", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await boot(page);
  await open(page);
  await press(page, button(page, "Clay blocks"));
  for (const space of [/^Thesis/, /^Demo reel/, /^DevPulse/]) {
    await page.getByRole("tab", { name: space }).click();
    await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-wall", "reel");
  }
  const frame = await settings(page).boundingBox();
  await press(page, button(page, "125%"));
  await expect(settings(page).locator("[data-wincontent]")).toHaveCSS("zoom", "1.25");
  expect(await settings(page).boundingBox()).toEqual(frame);
  await press(page, button(page, "Light"));
  await page.reload();
  await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-wall", "reel");
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  expect(problems).toEqual([]);
});

test("unbuilt entry points say their phase; the AI is never offered Settings", async ({ page }) => {
  await boot(page);
  await open(page);
  const cases = [["Memory", "Open Memory", 4], ["Modes", "Open Adaptive Modes", 4], ["Software", "Open Software Center", 4], ["Notifications", "Open Notifications", 3], ["Network", "Quick controls", 3], ["Users", "Lock now", 3], ["Users", "Sign out", 3], ["Users", "Restart", 3], ["Users", "Recovery", 3]] as const;
  for (const [section, name, phase] of cases) {
    await press(page, nav(page, section));
    await expect(nav(page, section)).toHaveAttribute("aria-current", "true");
    await press(page, button(page, name));
    await expect(page.getByRole("status").filter({ hasText: "Not built yet" })).toContainText(`Not built yet (Phase ${phase})`);
  }
  await title(page).focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toHaveAccessibleName("Settings");
  await expect(page.getByRole("menuitem", { name: /Ask MOSAIC AI/ })).toHaveCount(0);
});

test("the Spine and desktop menus open Settings and focus it", async ({ page }) => {
  await boot(page);
  await spineSettings(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(title(page)).toBeFocused();
  await press(page, nav(page, "Windows"));
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().openMenu({ kind: "desk", x: 400, y: 300 }));
  await page.getByRole("menuitem", { name: /^Wallpaper and appearance/ }).click();
  await expect(nav(page, "Appearance")).toHaveAttribute("aria-current", "true");
  await expect(title(page)).toBeFocused();
});

test("reset: Cancel and Esc keep preferences, confirm restores the defaults", async ({ page }) => {
  await boot(page);
  await open(page);
  await press(page, button(page, "Clay blocks"));
  await press(page, nav(page, "Users"));
  const reset = button(page, "Reset…");
  const box = settings(page).getByRole("alertdialog");
  await press(page, reset);
  await expect(box).toContainText("Clears the preferences saved in this browser and reloads. Everything from this session is lost. This cannot be undone.");
  await expect(box.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(reset).toBeFocused();
  await press(page, reset);
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().say("Simulated check", "body", "neutral"));
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("Simulated check"); // Esc closed the dialog only
  expect((await stored(page)).wallpaper).toBe("reel");
  await press(page, reset);
  await press(page, box.getByRole("button", { name: "Reset and reload" }));
  await expect(settings(page)).toHaveCount(0);
  await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-wall", "dev");
  expect(await stored(page)).toBeNull();
});

test("minimizing Settings returns focus to the Spine button", async ({ page }) => {
  await boot(page);
  await open(page);
  await press(page, button(page, "Minimize Settings"));
  await expect(spineSettings(page)).toBeFocused();
});

for (const scene of ["?scene=settings", "?scene=light"]) {
  test(`axe: every Settings section is clean ${scene}`, async ({ page }) => {
    await boot(page, scene);
    if (scene === "?scene=light") await open(page);
    for (const section of ["Appearance", "Windows", "Memory", "AI", "Modes", "Network", "Software", "Notifications", "Users"]) {
      await press(page, nav(page, section));
      if (section === "Users") await press(page, button(page, "Reset…"));
      expect((await new AxeBuilder({ page }).include("[data-testid=win-settings]").analyze()).violations).toEqual([]);
    }
  });
}

// AI model states
type Hist = { __history: { getState(): { entries: { title: string }[] } } };
const panel = (page: Page) => page.getByRole("dialog", { name: "Ask MOSAIC" });
const askHint = (page: Page) => page.getByRole("button", { name: /Ask MOSAIC$/ });
const sentCount = (page: Page) => page.evaluate(() => (window as unknown as Hist).__history.getState().entries.filter((e) => e.title.startsWith("Sent a request")).length);
const chooseAi = async (page: Page, name: string) => {
  await open(page);
  await press(page, nav(page, "AI"));
  await press(page, button(page, name));
  await press(page, button(page, "Minimize Settings"));
};

test("cloud: the box lists the data and a held Enter on Send once records one entry", async ({ page }) => {
  await boot(page);
  await chooseAi(page, "Ask for cloud");
  await press(page, askHint(page));
  const field = panel(page).getByRole("textbox", { name: "Tell MOSAIC what to do" });
  await expect(panel(page)).toContainText("Cloud model, ask first");
  await field.fill("why is the test failing?");
  await page.keyboard.press("Enter");
  const box = panel(page).getByRole("group", { name: "Send this request?" });
  await expect(box).toContainText("A cloud model provider. Simulated: none is connected.");
  await expect(box).toContainText("why is the test failing?");
  await expect(box).toContainText("Terminal");
  await expect(box.getByRole("button", { name: "Do not send" })).toBeFocused();
  await expect(page.getByTestId("panel")).toHaveAttribute("data-ai", "waiting");
  expect(await sentCount(page)).toBe(0);
  await page.keyboard.press("Shift+Tab");
  await expect(box.getByRole("button", { name: "Send once" })).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(box).toHaveCount(0);
  expect(await sentCount(page)).toBe(1);
  await expect(panel(page).getByRole("log")).toContainText("why is the test failing?");
});

test("cloud: Do not send leaves nothing behind", async ({ page }) => {
  await boot(page);
  await chooseAi(page, "Ask for cloud");
  await press(page, askHint(page));
  await panel(page).getByRole("textbox").fill("why is the test failing?");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter"); // focus is on Do not send
  await expect(panel(page)).toContainText("Not sent. Nothing left this computer.");
  expect(await sentCount(page)).toBe(0);
});

test("disabled: the panel says so, Open Settings lands in the AI section, the hint changes", async ({ page }) => {
  await boot(page);
  await chooseAi(page, "Disabled");
  await expect(askHint(page)).toContainText("AI is off · search still works");
  await press(page, askHint(page));
  await expect(panel(page)).toContainText("AI is disabled");
  await expect(panel(page)).toContainText("Turn it on in Settings");
  await expect(panel(page)).toContainText("AI is disabled. Search and apps still work.");
  await expect(panel(page).getByRole("textbox")).toHaveAttribute("aria-disabled", "true");
  await expect(panel(page).getByRole("button", { name: "Send · Enter" })).toBeDisabled();
  await expect(panel(page).getByRole("button", { name: /Prepare my DevPulse/ })).toHaveCount(0);
  await press(page, panel(page).getByRole("button", { name: "Open Settings" }));
  await expect(panel(page)).toHaveCount(0);
  await expect(nav(page, "AI")).toHaveAttribute("aria-current", "true");
  await expect(title(page)).toBeFocused();
});

for (const theme of ["dark", "light"] as const) {
  test(`axe: AI off and asking are clean (${theme})`, async ({ page }) => {
    await boot(page, theme === "light" ? "?scene=light" : "");
    await chooseAi(page, "Ask for cloud");
    await press(page, askHint(page));
    await panel(page).getByRole("textbox").fill("why is the test failing?");
    await page.keyboard.press("Enter");
    await expect(panel(page).getByRole("group", { name: "Send this request?" })).toBeVisible();
    await page.waitForTimeout(400); // fades would skew contrast
    expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape");
    await chooseAi(page, "Disabled");
    await press(page, askHint(page));
    await page.waitForTimeout(400); // fades would skew contrast
    expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
  });
}
