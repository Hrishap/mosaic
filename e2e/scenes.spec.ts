import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Phase 1 scene acceptance (docs/09): the three desktop scenes at 1440x900.
const KEY = "mosaic.system.v1";
const SCENES = ["work", "arrange", "light"] as const;
type Prefs = { motion?: "on" | "off"; transparency?: "on" | "off" };

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  (page as Page & { problems: string[] }).problems = problems;
  await page.setViewportSize({ width: 1440, height: 900 });
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([]);
});

async function openScene(page: Page, scene: string, prefs: Prefs = {}) {
  await page.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    [KEY, JSON.stringify({ v: 1, theme: "dark", motion: "on", transparency: "on", scale: 100, ...prefs })],
  );
  await page.goto(`/?scene=${scene}`);
  await page.waitForFunction(() => "__shell" in window);
  await expect(page.getByTestId("win-code")).toBeVisible();
  if (scene === "arrange") await expect(page.getByRole("dialog", { name: "Arrange this space" })).toBeVisible();
}
const setTheme = async (page: Page, theme: "dark" | "light") => {
  await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
};

for (const scene of SCENES) {
  for (const theme of ["dark", "light"] as const) {
    test(`${scene} ${theme}: no console errors, axe 0 violations`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openScene(page, scene, { motion: "off" });
      if (scene === "light") await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await setTheme(page, theme);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
    });
  }
}

test("keyboard only: Spine, every window's tab buttons, workspace tabs and the Arrange panel", async ({ page }) => {
  await openScene(page, "work");
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const name = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
      const where = el.closest("nav[aria-label=Spine]") ? "spine" : el.closest("[data-wintab]") ? "wintab" : el.closest("[role=tablist][aria-label=Workspaces]") ? "space" : el.closest("[role=dialog]") ? "panel" : "other";
      const s = getComputedStyle(el);
      return { key: `${where}:${name}`, where, ring: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 };
    });
  const names = (sel: string) => page.locator(sel).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent!.trim()));
  const spine = (await names("nav[aria-label=Spine] button")).map((n) => `spine:${n}`);
  const wintabs = (await names("[data-testid^=win-]:not([inert]) [data-wintab] button")).map((n) => `wintab:${n}`);
  expect(spine.length).toBeGreaterThanOrEqual(16);
  expect(wintabs).toHaveLength(12); // Code, Browser, Terminal; Notes starts minimized
  const seen = new Set<string>();
  const press = async (key: string) => {
    await page.keyboard.press(key);
    const f = await focused();
    if (f.where !== "other") expect(f.ring, `focus ring on ${f.key}`).toBe(true);
    seen.add(f.key);
    return f;
  };
  const wanted = [...spine, ...wintabs];
  for (let i = 0; i < 150 && !(wanted.every((k) => seen.has(k)) && [...seen].some((k) => k.startsWith("space:"))); i++) await press("Tab");
  expect(wanted.filter((k) => !seen.has(k))).toEqual([]);

  // Workspace tabs: one Tab stop, arrows reach the rest.
  const tabs = page.getByRole("tablist", { name: "Workspaces" }).getByRole("tab");
  for (let i = 0; i < 150 && (await focused()).where !== "space"; i++) await press("Tab");
  await expect(tabs.nth(0)).toBeFocused();
  for (const i of [1, 2]) {
    await press("ArrowRight");
    await expect(tabs.nth(i)).toBeFocused();
  }

  // Arrange panel: reach its Spine button, open it, Tab through every control, Esc back.
  const arrange = page.getByRole("button", { name: "Arrange windows", exact: true });
  for (let i = 0; i < 150 && !(await arrange.evaluate((e) => e === document.activeElement)); i++) await press("Tab");
  await expect(arrange).toBeFocused();
  await press("Enter");
  const panel = page.getByRole("dialog", { name: "Arrange this space" });
  await expect(panel.getByRole("button", { name: /^Build/ })).toBeFocused();
  const controls = await panel.getByRole("button").count();
  const inPanel = new Set([(await focused()).key]);
  for (let i = 0; i < controls; i++) {
    await press("Tab");
    await press("Shift+Tab");
    const f = await press("Tab");
    if (f.where === "panel") inPanel.add(f.key);
  }
  await page.keyboard.press("Shift+Tab");
  for (let i = 0; i < controls + 2; i++) {
    const f = await press("Shift+Tab");
    if (f.where === "panel") inPanel.add(f.key);
  }
  expect(inPanel.size).toBe(controls); // Done, three presets, link, save, load, undo
  await panel.getByRole("button", { name: /^Build/ }).focus();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(arrange).toBeFocused();
});

// Every element of every window: longest transition and any running animation.
const motion = (page: Page) =>
  page.evaluate(() => {
    const els = [...document.querySelectorAll("[data-testid^=win-], [data-testid^=win-] *")].map((e) => getComputedStyle(e));
    return {
      transitions: els.filter((s) => s.transitionDuration.split(",").some((d) => parseFloat(d) > 0)).length,
      animations: els.filter((s) => s.animationName !== "none").length,
    };
  });
const activeShadow = (page: Page) => page.locator('[data-testid=win-code] [data-active="true"][data-linked]').evaluate((e) => getComputedStyle(e).boxShadow);

for (const scene of SCENES) {
  test(`${scene}: Reduce motion setting and OS emulation give 0 s window transitions, no ambient shadow`, async ({ page }) => {
    await openScene(page, scene);
    expect((await motion(page)).transitions).toBeGreaterThan(0);
    expect(await activeShadow(page)).toContain("48px");

    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await motion(page)).toEqual({ transitions: 0, animations: 0 });
    expect(await activeShadow(page)).not.toContain("48px"); // docs/03 section 4
    await page.emulateMedia({ reducedMotion: "no-preference" });

    await openScene(page, scene, { motion: "off" });
    await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
    expect(await motion(page)).toEqual({ transitions: 0, animations: 0 });
    expect(await activeShadow(page)).not.toContain("48px");
  });

  // There is no blur before Phase 2, so the only thing this setting removes today is the ambient shadow.
  test(`${scene}: Reduce transparency changes only the ambient shadow; nothing blurs either way`, async ({ page }) => {
    const blurred = () =>
      page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => {
        const s = getComputedStyle(e);
        return s.backdropFilter !== "none" || /blur\([1-9]/.test(s.filter);
      }).length);
    await openScene(page, scene);
    expect(await blurred()).toBe(0);
    const before = await activeShadow(page);
    await openScene(page, scene, { transparency: "off" });
    await expect(page.locator("html")).toHaveAttribute("data-transparency", "off");
    expect(await blurred()).toBe(0);
    const after = await activeShadow(page);
    expect(before).toContain("48px");
    expect(after).not.toContain("48px");
    expect(after).toContain("16px 16px 0px"); // the hard shadow stays
    expect((await motion(page)).transitions).toBeGreaterThan(0);
  });
}

// ---- Differences found against the reference screenshots. ----
const bg = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).backgroundColor);
const brightness = (rgb: string) => rgb.match(/\d+/g)!.slice(0, 3).reduce((a, n) => a + Number(n), 0) / 3;

test("work: the terminal already shows the failing test run", async ({ page }) => {
  await openScene(page, "work");
  const log = page.getByRole("log", { name: "Terminal output" });
  await expect(log).toContainText("devpulse ❯ npm test");
  await expect(log).toContainText("tests/pulse.test.ts:18");
});

test("terminal stays dark and app tiles keep their colour in both themes; the web page stays light", async ({ page }) => {
  await openScene(page, "work");
  const read = async () => ({
    term: await bg(page, "[data-testid=win-term] [data-term]"),
    page: await bg(page, "[data-testid=win-web] [id$=panel-dash]"),
    tile: await page.locator("[data-spine-app=web] svg path").first().evaluate((e) => getComputedStyle(e).fill),
  });
  const dark = await read();
  await setTheme(page, "light");
  const light = await read();
  expect(light).toEqual(dark);
  expect(brightness(dark.term)).toBeLessThan(40);
  expect(brightness(dark.page)).toBeGreaterThan(220);
});

test("work: browser lists repositories and its score is not hidden behind the Code window", async ({ page }) => {
  await openScene(page, "work");
  const web = page.getByTestId("win-web");
  const repos = web.getByRole("list", { name: "Repositories" });
  await expect(repos.getByRole("listitem")).toHaveCount(4);
  await expect(repos.locator("[aria-current=true]")).toContainText("pulse-web");
  const score = (await web.getByTestId("web-score").boundingBox())!;
  const code = (await page.getByTestId("win-code").boundingBox())!;
  expect(score.x).toBeGreaterThanOrEqual(code.x + code.width);
});

test("arrange: the browser sidebar reaches the bottom of a scrolled page", async ({ page }) => {
  await openScene(page, "arrange");
  const gap = await page.locator("[data-testid=win-web] [id$=panel-dash]").evaluate((e) => {
    e.scrollTop = e.scrollHeight;
    return e.getBoundingClientRect().bottom - e.firstElementChild!.getBoundingClientRect().bottom;
  });
  expect(gap).toBeLessThan(1);
});

test("work: the MOSAIC hint sits beside the workspaces and opening it changes nothing", async ({ page }) => {
  await openScene(page, "work");
  const hint = page.getByRole("button", { name: /2 tests are failing in DevPulse.*Ask MOSAIC/ });
  const box = (await hint.boundingBox())!;
  expect([Math.round(box.x), Math.round(box.y), Math.round(box.height)]).toEqual([628, 836, 42]);
  const sets = () => page.evaluate(() => JSON.stringify((window as unknown as { __shell: { getState(): { sets: unknown } } }).__shell.getState().sets));
  const before = await sets();
  await hint.click();
  await expect(page.getByRole("dialog", { name: "Ask MOSAIC" })).toBeVisible();
  expect(await sets()).toBe(before);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /^Thesis/ }).click();
  await expect(page.getByRole("button", { name: /Summarize the open paper.*Ask MOSAIC/ })).toBeVisible();
});

// A reload with every stored 2c preference: the server markup carries defaults, so a mismatch would log a hydration error.
test("stored wallpaper, contrast and scale apply on load without console errors", async ({ page }) => {
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ v: 1, theme: "light", wallpaper: "reel", contrast: "on", scale: 125 })]);
  await page.goto("/?scene=work");
  const win = page.getByTestId("win-code");
  await expect(win).toBeVisible();
  await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-wall", "reel");
  await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-space", "dev");
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "on");
  const content = win.locator("[data-wincontent]");
  await expect(content).toHaveCSS("zoom", "1.25");
  await expect(win.locator("[data-wintab]")).toHaveCSS("font-size", "13px");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("16px");
  // The zoomed content still fills the window body (3 px top edge).
  const [c, b] = await content.evaluate((e) => [e, e.parentElement!].map((n) => n.getBoundingClientRect().toJSON() as DOMRect));
  expect(Math.abs(c.width - b.width)).toBeLessThan(1);
  expect(Math.abs(c.bottom - b.bottom)).toBeLessThan(1);
});
