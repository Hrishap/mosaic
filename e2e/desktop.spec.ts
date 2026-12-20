import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

const KEY = "mosaic.system.v1";

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  (page as Page & { problems: string[] }).problems = problems;
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([]);
});

const stage = (page: Page) => page.locator("[data-stage-scale]");
const scaleOf = async (page: Page) => Number(await stage(page).getAttribute("data-stage-scale"));

test("1440x900: stage is 1440x900 at scale 1", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(stage(page)).toHaveAttribute("data-stage-scale", "1");
  await expect(stage(page)).toBeVisible();
  const box = await stage(page).boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: 1440, height: 900 });
});

test("1000x700: stage shrinks to fit and is centred", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto("/");
  await expect(stage(page)).toHaveAttribute("data-stage-scale", /0\./);
  const s = await scaleOf(page);
  expect(s).toBeLessThan(1);
  const box = (await stage(page).boundingBox())!;
  expect(box.width).toBeCloseTo(1440 * s, 0);
  expect(box.x + box.width / 2).toBeCloseTo(500, 0);
  expect(box.y + box.height / 2).toBeCloseTo(350, 0);
  expect(box.x).toBeGreaterThanOrEqual(-0.5);
  expect(box.y).toBeGreaterThanOrEqual(-0.5);
});

test("2000x1200: stage scales up", async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 1200 });
  await page.goto("/");
  await expect(stage(page)).toHaveAttribute("data-stage-scale", /^1\./);
  expect(await scaleOf(page)).toBeGreaterThan(1);
});

test("2000x900: wide window fills edge to edge, no side bars", async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 900 });
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  const box = (await stage(page).boundingBox())!;
  expect(box).toMatchObject({ x: 0, y: 0, width: 2000, height: 900 });
});

test("800x600: small-screen page links to the guide, no stage; the guide fits without sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto("/");
  await expect(stage(page)).toHaveCount(0);
  const link = page.getByRole("link", { name: "Read the guide" });
  await expect(link).toHaveAttribute("href", "/guide");
  await link.click();
  await expect(page.getByRole("heading", { name: "Using MOSAIC OS" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("scene=light overrides the theme without storing it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("scene=light survives other preference changes; a theme change clears it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=light");
  await page.getByRole("link", { name: "Guide" }).click();
  await page.getByRole("link", { name: "Design gallery" }).click(); // client-side: shell state persists
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Reduce motion" }).click();
  await expect(html).toHaveAttribute("data-motion", "off");
  await page.getByRole("button", { name: "Reduce transparency" }).click();
  await expect(html).toHaveAttribute("data-transparency", "off");
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Light theme" }).click();
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
});

test("scene=bogus renders the normal desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=bogus");
  await expect(page.getByRole("main", { name: "Desktop" })).toBeVisible();
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: no violations on / ${scene || "(dark)"}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/" + scene);
    await expect(page.getByRole("main", { name: "Desktop" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", scene ? "light" : "dark");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

// ---- Window component (Task 5). Stage-area coordinates: stage x minus the 68 px Spine. ----
type Frame = { x: number; y: number; w: number; h: number; max: boolean; min: boolean; z: number };
type Hook = { getState(): { current: string; sets: Record<string, (Frame & { app: string })[]> } & Record<string, (...a: unknown[]) => void> };
const geo = (page: Page, app: string) =>
  page.evaluate((a) => {
    const s = (window as unknown as { __shell: Hook }).__shell.getState();
    return s.sets[s.current].find((w) => w.app === a) as Frame;
  }, app);
const shellDo = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => (window as unknown as { __shell: Hook }).__shell.getState()[f as string](...(a as unknown[])), [fn, args] as const);
const frame = (page: Page, app: string) => page.getByTestId(`win-${app}`);
const tabBtn = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name} .* window:`) });
const ghost = (page: Page) => page.getByTestId("snap-ghost");
const center = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function openDesktop(page: Page, w = 1440, h = 900) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto("/");
  await expect(frame(page, "code")).toBeVisible();
}
async function dragTab(page: Page, name: string, dx: number, dy: number, release = true) {
  const c = await center(tabBtn(page, name));
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + dx, c.y + dy, { steps: 5 });
  if (release) await page.mouse.up();
  return c;
}
async function tabToLabel(page: Page, prefix: string) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const label = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    if (label.startsWith(prefix) && label.includes("window:")) return;
  }
  throw new Error(`focus target "${prefix}" not reached by Tab`);
}
const focusTab = (page: Page, name: string) => tabToLabel(page, `${name} `);

test("drag: Code tab 100 px right moves x by exactly 100 stage px at scale 1", async ({ page }) => {
  await openDesktop(page);
  const before = await geo(page, "code");
  await dragTab(page, "Code", 100, 0);
  const after = await geo(page, "code");
  expect(after.x).toBe(before.x + 100);
  expect(after.y).toBe(before.y);
});

test("drag at scale 1.25: 100 px pointer move is 80 stage px", async ({ page }) => {
  await openDesktop(page, 1800, 1125);
  expect(await scaleOf(page)).toBe(1.25);
  const before = await geo(page, "code");
  await dragTab(page, "Code", 100, 0);
  expect((await geo(page, "code")).x).toBe(before.x + 80);
});

test("snap ghosts: left, right, top; release snaps", async ({ page }) => {
  const cases = [
    { to: [40, 400], rect: [16, 16, 808, 868] },
    { to: [1430, 400], rect: [840, 16, 516, 868] },
    { to: [700, 4], rect: [16, 16, 1340, 868] },
  ] as const;
  for (const c of cases) {
    await openDesktop(page);
    await page.reload();
    await expect(frame(page, "code")).toBeVisible();
    const start = await center(tabBtn(page, "Code"));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(c.to[0], c.to[1], { steps: 6 });
    await expect(ghost(page)).toHaveAttribute("data-on", "true");
    await expect(ghost(page)).toHaveAttribute("aria-hidden", "true");
    const b = (await ghost(page).boundingBox())!;
    expect([b.x - 68, b.y, b.width, b.height].map(Math.round)).toEqual([...c.rect]);
    await page.mouse.up();
    await expect(ghost(page)).toHaveAttribute("data-on", "false");
    const g = await geo(page, "code");
    expect([g.x, g.y, g.w, g.h]).toEqual([...c.rect]);
  }
});

test("Escape mid-drag restores the frame, no ghost, no snap", async ({ page }) => {
  await openDesktop(page);
  const before = await geo(page, "code");
  await dragTab(page, "Code", -400, 0, false);
  await expect(ghost(page)).toHaveAttribute("data-on", "true");
  await page.keyboard.press("Escape");
  await expect(ghost(page)).toHaveAttribute("data-on", "false");
  expect(await geo(page, "code")).toMatchObject({ x: before.x, y: before.y, w: before.w, h: before.h });
  await page.mouse.move(300, 300);
  await page.mouse.up();
  expect(await geo(page, "code")).toMatchObject({ x: before.x, y: before.y, w: before.w, h: before.h });
});

test("pointercancel mid-drag restores the frame, no ghost, no snap", async ({ page }) => {
  await openDesktop(page);
  const before = await geo(page, "code");
  await dragTab(page, "Code", -400, 0, false);
  await expect(ghost(page)).toHaveAttribute("data-on", "true");
  await tabBtn(page, "Code").dispatchEvent("pointercancel", { pointerId: 1, bubbles: true });
  await expect(ghost(page)).toHaveAttribute("data-on", "false");
  expect(await geo(page, "code")).toMatchObject({ x: before.x, y: before.y, w: before.w, h: before.h });
  await page.mouse.up();
  expect(await geo(page, "code")).toMatchObject({ x: before.x, y: before.y });
});

test("resize: corner clamps at 340x220; edges resize one axis", async ({ page }) => {
  await openDesktop(page);
  const handle = (h: string) => frame(page, "code").locator(`[data-handle="${h}"]`);
  const drag = async (h: string, dx: number, dy: number) => {
    const c = await center(handle(h));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + dx, c.y + dy, { steps: 5 });
    await page.mouse.up();
  };
  const g0 = await geo(page, "code");
  await drag("e", 40, 30);
  expect(await geo(page, "code")).toMatchObject({ w: g0.w + 40, h: g0.h });
  await drag("s", 40, 30);
  expect(await geo(page, "code")).toMatchObject({ w: g0.w + 40, h: g0.h + 30 });
  await drag("se", -900, -700);
  expect(await geo(page, "code")).toMatchObject({ w: 340, h: 220 });
});

test("double-click on the tab maximizes to the 1372x900 area; again restores", async ({ page }) => {
  await openDesktop(page);
  const g0 = await geo(page, "code");
  const box = async () => (await frame(page, "code").boundingBox())!;
  await tabBtn(page, "Code").dblclick();
  expect((await geo(page, "code")).max).toBe(true);
  await expect.poll(async () => { const b = await box(); return [b.x, b.y, b.width, b.height].map(Math.round); }).toEqual([68, 0, 1372, 900]);
  await tabBtn(page, "Code").dblclick();
  expect((await geo(page, "code")).max).toBe(false);
  await expect.poll(async () => { const b = await box(); return [b.x - 68, b.y, b.width, b.height].map(Math.round); }).toEqual([g0.x, g0.y, g0.w, g0.h]);
});

test("Minimize hides the window from Tab and screen readers; reopening restores", async ({ page }) => {
  await openDesktop(page);
  await page.getByRole("button", { name: "Minimize Code" }).click();
  const f = frame(page, "code");
  await expect(f).toHaveAttribute("aria-hidden", "true");
  await expect(f).toHaveAttribute("inert", "");
  await expect(f).toBeHidden();
  expect((await geo(page, "code")).min).toBe(true);
  await page.getByRole("link", { name: "Guide" }).focus();
  const visited: boolean[] = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    visited.push(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="win-code"]')));
  }
  expect(visited).not.toContain(true);
  await shellDo(page, "open", "code");
  await expect(f).toBeVisible();
  await expect(f).not.toHaveAttribute("aria-hidden", "true");
  await expect(f).not.toHaveAttribute("inert");
});

test("the same DOM node survives maximize and minimize cycles", async ({ page }) => {
  await openDesktop(page);
  const h = (await frame(page, "code").elementHandle())!;
  const same = async () => page.evaluate(([a, b]) => a === b, [h, (await frame(page, "code").elementHandle())!] as const);
  await page.getByRole("button", { name: "Maximize Code" }).click();
  await page.getByRole("button", { name: "Maximize Code" }).click();
  expect(await same()).toBe(true);
  await page.getByRole("button", { name: "Minimize Code" }).click();
  await expect(frame(page, "code")).toBeHidden();
  await shellDo(page, "open", "code");
  await expect(frame(page, "code")).toBeVisible();
  expect(await same()).toBe(true);
});

test("Close removes the window within 200 ms of animation, instantly with reduced motion", async ({ page }) => {
  await openDesktop(page);
  const timeClose = () =>
    page.evaluate(
      () =>
        new Promise<number>((res) => {
          const el = document.querySelector('[data-testid="win-code"]')!;
          const t0 = performance.now();
          const mo = new MutationObserver(() => {
            if (!document.contains(el)) { mo.disconnect(); res(performance.now() - t0); }
          });
          mo.observe(document.body, { childList: true, subtree: true });
          (el.querySelector('button[aria-label="Close Code"]') as HTMLElement).click();
        }),
    );
  expect(await timeClose()).toBeLessThan(600); // loose: animation is 180 ms, timing varies by machine
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(frame(page, "code")).toBeVisible();
  expect(await timeClose()).toBeLessThan(150); // under the 180 ms animation
});

test("Minimize and Close still complete when the animation never ends", async ({ page }) => {
  await openDesktop(page);
  await page.addStyleTag({ content: '[data-testid^="win-"] * { animation: none !important; }' });
  await page.getByRole("button", { name: "Minimize Code" }).click();
  await expect(frame(page, "code")).toBeHidden({ timeout: 2000 });
  await shellDo(page, "open", "code");
  await expect(frame(page, "code")).toBeVisible();
  await page.getByRole("button", { name: "Close Code" }).click();
  await expect(frame(page, "code")).toHaveCount(0, { timeout: 2000 });
});

test("keyboard: Alt+Arrow moves, Alt+Shift+Arrow resizes, Alt+Enter maximizes", async ({ page }) => {
  await openDesktop(page);
  const g0 = await geo(page, "code");
  await focusTab(page, "Code");
  await page.keyboard.press("Alt+ArrowRight");
  expect((await geo(page, "code")).x).toBe(g0.x + 16);
  await page.keyboard.press("Alt+Shift+ArrowDown");
  expect((await geo(page, "code")).h).toBe(g0.h + 16);
  await page.keyboard.press("Alt+Enter");
  expect((await geo(page, "code")).max).toBe(true);
});

test("focus ring: 2 px --focus outline on the tab and each window button", async ({ page }) => {
  await openDesktop(page);
  const want = await page.evaluate(() => {
    const e = document.createElement("i");
    e.style.color = "var(--focus)";
    document.body.append(e);
    const c = getComputedStyle(e).color;
    e.remove();
    return c;
  });
  const ring = () =>
    page.evaluate(() => {
      const s = getComputedStyle(document.activeElement!);
      return { w: s.outlineWidth, c: s.outlineColor, st: s.outlineStyle };
    });
  await focusTab(page, "Code");
  expect(await ring()).toEqual({ w: "2px", c: want, st: "solid" });
  for (const n of ["Minimize Code", "Maximize Code", "Close Code"]) {
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: n })).toBeFocused();
    expect(await ring()).toEqual({ w: "2px", c: want, st: "solid" });
  }
});

test("clicking a window raises it", async ({ page }) => {
  await openDesktop(page);
  const z = (app: string) => frame(page, app).evaluate((e) => Number(getComputedStyle(e).zIndex));
  expect(await z("web")).toBeLessThan(await z("code"));
  await page.mouse.click(68 + 832, 90); // Browser body, above the Code window
  const [w, c, t] = [await z("web"), await z("code"), await z("term")];
  expect(w).toBeGreaterThan(c);
  expect(w).toBeGreaterThan(t);
});

// ---- Spine, wallpaper, workspaces (Task 6) ----
const spine = (page: Page) => page.getByRole("navigation", { name: "Spine" });
const runBtn = (page: Page, name: string) => spine(page).getByRole("button", { name: new RegExp(`^${name}( ·|$)`) });
const wsTab = (page: Page, name: string) => page.getByRole("tablist", { name: "Workspaces" }).getByRole("tab", { name: new RegExp(`^${name}`) });

test("spine: 68 px wide, left, with logo, clock and badge", async ({ page }) => {
  await openDesktop(page);
  const b = (await spine(page).boundingBox())!;
  expect([b.x, b.y, b.width, b.height]).toEqual([0, 0, 68, 900]);
  await expect(spine(page).getByRole("button", { name: "Applications" })).toBeVisible();
  await expect(spine(page)).toContainText("14");
  await expect(spine(page)).toContainText("20");
  await expect(spine(page)).toContainText("FRI 27");
  await expect(spine(page).getByTestId("spine-badge")).toHaveText("9");
  await expect(spine(page).getByRole("button", { name: /unread notifications/ })).toBeVisible();
});

test("spine: running apps mirror the workspace, active one is marked", async ({ page }) => {
  await openDesktop(page);
  for (const n of ["Code", "Browser", "Terminal", "Notes"]) await expect(runBtn(page, n)).toBeVisible();
  await expect(runBtn(page, "Files")).toHaveCount(0);
  await expect(runBtn(page, "Notes")).toHaveAccessibleName("Notes · minimized");
  await expect(runBtn(page, "Code")).toHaveAccessibleName("Code · active");
});

test("spine: clicking a running app restores and focuses that window", async ({ page }) => {
  await openDesktop(page);
  expect((await geo(page, "notes")).min).toBe(true);
  await runBtn(page, "Notes").click();
  expect((await geo(page, "notes")).min).toBe(false);
  await expect(frame(page, "notes")).toBeVisible();
  await expect(runBtn(page, "Notes")).toHaveAccessibleName("Notes · active");
  await expect(runBtn(page, "Code")).toHaveAccessibleName("Code");
  await runBtn(page, "Code").click(); // raises a visible window too
  await expect(runBtn(page, "Code")).toHaveAccessibleName("Code · active");
  await expect(page.locator("[data-testid=win-code] button").first()).toBeFocused();
});

test("minimizing a window moves focus to its Spine button, not body", async ({ page }) => {
  await openDesktop(page);
  await page.getByRole("button", { name: "Minimize Code" }).click();
  await expect(frame(page, "code")).toBeHidden();
  await expect(runBtn(page, "Code")).toBeFocused();
  await expect(runBtn(page, "Code")).toHaveAccessibleName("Code · minimized");
});

test("workspace tabs: roving tabindex, arrows move, Enter and click switch; each keeps its windows", async ({ page }) => {
  await openDesktop(page);
  const dev = wsTab(page, "DevPulse"), study = wsTab(page, "Thesis"), reel = wsTab(page, "Demo reel");
  await expect(page.getByRole("tablist", { name: "Workspaces" })).toBeVisible();
  await expect(dev).toHaveAttribute("aria-selected", "true");
  await expect(dev).toHaveAttribute("tabindex", "0");
  await expect(study).toHaveAttribute("tabindex", "-1");
  const panel = await dev.getAttribute("aria-controls");
  expect(panel).toBeTruthy();
  await expect(page.locator(`[id="${panel}"]`)).toHaveAttribute("role", "tabpanel");
  await expect(dev).toContainText("4 open");
  await dev.focus();
  await page.keyboard.press("ArrowRight");
  await expect(study).toBeFocused();
  await expect(dev).toHaveAttribute("aria-selected", "true"); // moving focus does not switch
  await expect(study).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("ArrowRight");
  await expect(reel).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dev).toBeFocused(); // wraps
  await page.keyboard.press("ArrowLeft");
  await expect(reel).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(study).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("workspace-name")).toHaveText("Thesis");
  await expect(frame(page, "pdf")).toBeVisible();
  await expect(frame(page, "code")).toHaveCount(0); // hidden workspaces carry another test id
  const away = page.getByTestId("away-dev-code");
  await expect(away).toBeHidden();
  await expect(away).toHaveAttribute("inert", "");
  await reel.click();
  await expect(frame(page, "files")).toBeVisible();
  await expect(frame(page, "pdf")).toHaveCount(0);
  await expect(page.getByTestId("away-study-pdf")).toBeHidden();
  await dev.click();
  await expect(frame(page, "code")).toBeVisible();
  await expect(runBtn(page, "Terminal")).toBeVisible();
});

test("the Spine Memory button opens Memory, with no placeholder toast and no second tile", async ({ page }) => {
  await openDesktop(page);
  await spine(page).getByRole("button", { name: "Memory", exact: true }).click();
  await expect(page.getByTestId("win-memory")).toContainText("simulated index");
  await expect(spine(page).locator('[data-spine-app="memory"]')).toHaveCount(1);
  await expect(page.getByText("Not built yet")).toHaveCount(0);
});

test("spine buttons show a visible focus ring", async ({ page }) => {
  await openDesktop(page);
  await runBtn(page, "Code").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const w = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineWidth);
  expect(w).toBe("2px");
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: spine and workspaces clean ${scene || "(dark)"}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/" + scene);
    await expect(spine(page)).toBeVisible();
    await expect(wsTab(page, "DevPulse")).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).include("nav[aria-label=Spine]").include("[role=tablist]").analyze();
    expect(violations).toEqual([]);
  });
}

// ---- Notes app (Task 7). ----
const openNotes = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/" + scene);
  await expect(frame(page, "code")).toBeVisible();
  await shellDo(page, "open", "notes");
  await expect(page.getByRole("textbox", { name: /standup-2026-11-27\.md/ })).toBeVisible();
};

test("notes: typing edits the text and changes nothing in the shell", async ({ page }) => {
  await openNotes(page);
  const box = page.getByRole("textbox", { name: /standup-2026-11-27\.md/ });
  await expect(page.getByText(/Simulated/).first()).toBeVisible();
  const before = await page.evaluate(() => JSON.stringify((window as unknown as { __shell: Hook }).__shell.getState().sets));
  await box.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" wasd qe 123 [] / ?");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue(/wasd qe 123 \[\] \/ \?\n$/);
  await expect(box).toBeFocused();
  const after = await page.evaluate(() => JSON.stringify((window as unknown as { __shell: Hook }).__shell.getState().sets));
  expect(after).toBe(before);
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: notes clean ${scene || "(dark)"}`, async ({ page }) => {
    await openNotes(page, scene);
    const { violations } = await new AxeBuilder({ page }).include("[data-testid=win-notes]").analyze();
    expect(violations).toEqual([]);
  });
}

// ---- Terminal app (Task 7). ----
const openTerm = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/" + scene);
  await expect(frame(page, "code")).toBeVisible();
  await shellDo(page, "open", "term");
  await expect(page.getByRole("textbox", { name: "Terminal command" })).toBeVisible();
};

test("terminal: runs scripted commands, typing never reaches shell shortcuts", async ({ page }) => {
  await openTerm(page);
  const box = page.getByRole("textbox", { name: "Terminal command" });
  const log = page.getByRole("log", { name: "Terminal output" });
  await expect(page.getByText(/Simulated/).first()).toBeVisible();
  const before = await page.evaluate(() => JSON.stringify((window as unknown as { __shell: Hook }).__shell.getState().sets));
  await box.focus();
  await page.keyboard.type("npm test");
  await page.keyboard.press("Enter");
  await expect(log).toContainText("tests/pulse.test.ts:18");
  await page.keyboard.type("wasd qe 123 [] / ?");
  await page.keyboard.press("Enter");
  await expect(log).toContainText("simulated terminal: command not available");
  await page.keyboard.type("clear");
  await page.keyboard.press("Enter");
  await expect(log).not.toContainText("pulse.test.ts");
  await expect(box).toBeFocused();
  const after = await page.evaluate(() => JSON.stringify((window as unknown as { __shell: Hook }).__shell.getState().sets));
  expect(after).toBe(before);
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: terminal clean ${scene || "(dark)"}`, async ({ page }) => {
    await openTerm(page, scene);
    const { violations } = await new AxeBuilder({ page }).include("[data-testid=win-term]").analyze();
    expect(violations).toEqual([]);
  });
}

// ---- Code app (Task 7). ----
const codeWin = (page: Page) => page.locator("[data-testid=win-code]");
const openCode = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/" + scene);
  await expect(frame(page, "code")).toBeVisible();
  await expect(codeWin(page).getByRole("tab", { name: "pulse.ts" })).toBeVisible();
};

test("code: tabs, arrow keys and Go to line moves the highlight to 18", async ({ page }) => {
  await openCode(page);
  const w = codeWin(page);
  await expect(w.getByText(/Simulated/).first()).toBeVisible();
  await expect(w.getByText("feat/api-v2")).toBeVisible();
  await expect(w.getByText("3 changed")).toBeVisible();
  await expect(w.getByText("2 failing")).toBeVisible();
  const t1 = w.getByRole("tab", { name: "pulse.ts" });
  const t2 = w.getByRole("tab", { name: "pulse.test.ts" });
  await expect(t1).toHaveAttribute("aria-selected", "true");
  await expect(w.locator("[aria-current=location]")).toContainText("/v2/repos");
  await t1.focus();
  await page.keyboard.press("ArrowRight");
  await expect(t2).toBeFocused();
  await expect(t1).toHaveAttribute("aria-selected", "true");
  await expect(t2).toHaveAttribute("aria-controls", /panel/);
  await w.getByRole("button", { name: "Go to line" }).click();
  await expect(t2).toHaveAttribute("aria-selected", "true");
  const hot = w.locator("[aria-current=location]");
  await expect(hot).toHaveCount(1);
  await expect(hot).toContainText("/v1/repos/r1/pulse");
  await expect(hot).toContainText("18");
  await expect(w.getByRole("tabpanel", { name: "pulse.test.ts" })).toBeVisible();
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: code clean ${scene || "(dark)"}`, async ({ page }) => {
    await openCode(page, scene);
    const { violations } = await new AxeBuilder({ page }).include("[data-testid=win-code]").analyze();
    expect(violations).toEqual([]);
    await codeWin(page).getByRole("button", { name: "Go to line" }).click();
    const again = await new AxeBuilder({ page }).include("[data-testid=win-code]").analyze();
    expect(again.violations).toEqual([]);
  });
}

// ---- Browser app (Task 7). ----
const webWin = (page: Page) => page.locator("[data-testid=win-web]");
const openWeb = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/" + scene);
  await expect(frame(page, "code")).toBeVisible();
  await shellDo(page, "open", "web");
  await expect(webWin(page).getByRole("tab", { name: "DevPulse · Overview" })).toBeVisible();
};

test("browser: simulated page, read-only address, tab switching with arrow keys", async ({ page }) => {
  await openWeb(page);
  const w = webWin(page);
  await expect(w.getByText(/Simulated page/)).toBeVisible();
  await expect(w.getByText("localhost:5173/repos/pulse-web")).toBeVisible();
  await expect(w.locator("input, iframe")).toHaveCount(0);
  await expect(w.getByText("86", { exact: true }).first()).toBeVisible();
  await expect(w.getByRole("table")).toContainText("Fri 27");
  await expect(w.getByText("Contract tests for /v2")).toBeVisible();
  const t1 = w.getByRole("tab", { name: "DevPulse · Overview" });
  const t2 = w.getByRole("tab", { name: "Pulse API v2" });
  await t1.focus();
  await page.keyboard.press("ArrowRight");
  await expect(t2).toBeFocused();
  await expect(t1).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(t2).toHaveAttribute("aria-selected", "true");
  await expect(w.getByRole("tabpanel", { name: "Pulse API v2" })).toBeVisible();
  await expect(w.getByText("docs.devpulse.local/api/v2/pulse")).toBeVisible();
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: browser clean ${scene || "(dark)"}`, async ({ page }) => {
    await openWeb(page, scene);
    const { violations } = await new AxeBuilder({ page }).include("[data-testid=win-web]").analyze();
    expect(violations).toEqual([]);
    await webWin(page).getByRole("tab", { name: "Pulse API v2" }).click();
    const again = await new AxeBuilder({ page }).include("[data-testid=win-web]").analyze();
    expect(again.violations).toEqual([]);
  });
}

// ---- Files app (Task 7). ----
const filesWin = (page: Page) => page.locator("[data-testid=win-files]");
const openFiles = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/" + scene);
  await expect(frame(page, "code")).toBeVisible();
  await shellDo(page, "open", "files");
  await expect(filesWin(page).getByRole("navigation", { name: "Places" })).toBeVisible();
};

test("files: keys work only while Files has focus", async ({ page }) => {
  await openFiles(page);
  const w = filesWin(page);
  await expect(w.getByText(/Simulated: no real file system/)).toBeVisible();
  await w.getByRole("button", { name: /^Downloads/ }).click();
  const row = w.getByRole("option", { name: /cleanup-tool\.sh/ });
  await row.click();
  // Focus is elsewhere in the shell (the Code window title button): nothing happens.
  await frame(page, "code").getByRole("button", { name: /window: use Alt\+Arrow/ }).focus();
  const before = await w.getByRole("option").count();
  await page.keyboard.press("F2");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+Shift+N");
  await expect(w.getByRole("textbox")).toHaveCount(0);
  await expect(w.getByRole("option")).toHaveCount(before);
  // Focus inside Files: F2 opens rename, Escape cancels, typing in the box is not a shortcut.
  await row.focus();
  await page.keyboard.press("F2");
  const box = w.getByRole("textbox", { name: /New name for/ });
  await expect(box).toBeFocused();
  await page.keyboard.type("Delete F2 new.sh");
  await page.keyboard.press("Control+Shift+N");
  await page.keyboard.press("Delete");
  await expect(box).toHaveValue("Delete F2 new.sh");
  await expect(w.getByRole("option")).toHaveCount(before);
  await page.keyboard.press("Enter");
  await expect(w.getByRole("option", { name: /Delete F2 new\.sh/ })).toBeVisible();
  await expect(w.getByRole("status")).toContainText("Renamed");
  await expect(w.getByRole("button", { name: "Undo" })).toBeVisible();
});

test("files: rename conflict, trash and restore, new folder numbering", async ({ page }) => {
  await openFiles(page);
  const w = filesWin(page);
  await w.getByRole("button", { name: /^Downloads/ }).click();
  const row = w.getByRole("option", { name: /cleanup-tool\.sh/ });
  await row.click();
  await w.getByRole("button", { name: "Rename" }).click();
  await w.getByRole("textbox", { name: /New name for/ }).fill("pulse-v2-design.pdf");
  await page.keyboard.press("Enter");
  await expect(w.getByRole("status")).toContainText("There is already something called");
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  // Delete moves to Trash, reversible, focus stays inside Files.
  await page.keyboard.press("Delete");
  await expect(w.getByRole("status")).toContainText("reversible");
  await expect(w.getByRole("option", { name: /cleanup-tool\.sh/ })).toHaveCount(0);
  await expect(w.getByRole("option", { selected: true })).toBeFocused();
  await w.getByRole("button", { name: /^Trash/ }).click();
  await w.getByRole("option", { name: /cleanup-tool\.sh/ }).click();
  await page.keyboard.press("Delete");
  await expect(w.getByRole("status")).toContainText("Permanent delete is not available");
  await w.getByRole("button", { name: "Restore" }).click();
  await expect(w.getByRole("status")).toContainText("Restored");
  await w.getByRole("button", { name: /^Downloads/ }).click();
  await expect(w.getByRole("option", { name: /cleanup-tool\.sh/ })).toBeVisible();
  // New folder: untitled folder, then untitled folder 2.
  await w.getByRole("button", { name: "New folder" }).click();
  await expect(w.getByRole("textbox", { name: /New name for/ })).toHaveValue("untitled folder");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Shift+N");
  await expect(w.getByRole("textbox", { name: /New name for/ })).toHaveValue("untitled folder 2");
  await page.keyboard.press("Enter");
  await w.getByRole("button", { name: "Undo" }).click();
  await expect(w.getByRole("option", { name: /untitled folder 2/ })).toHaveCount(0);
  // Arrow keys move selection through the list.
  await w.getByRole("option").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(w.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(w.getByRole("option").nth(1)).toBeFocused();
});

test("files: Save name button commits with the mouse; leaving the box cancels", async ({ page }) => {
  await openFiles(page);
  const w = filesWin(page);
  await w.getByRole("button", { name: /^Downloads/ }).click();
  await w.getByRole("option", { name: /cleanup-tool.sh/ }).click();
  await w.getByRole("button", { name: "Rename" }).click();
  await w.getByRole("textbox", { name: /New name for/ }).fill("mouse-saved.sh");
  const prevented = await w.getByRole("button", { name: "Save name" }).evaluate((b) => !b.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })));
  expect(prevented).toBe(true);
  await w.getByRole("button", { name: "Save name" }).click();
  await expect(w.getByRole("option", { name: /mouse-saved.sh/ })).toBeVisible();
  await w.getByRole("button", { name: "Rename" }).click();
  await w.getByRole("textbox", { name: /New name for/ }).fill("not-saved.sh");
  await w.getByRole("navigation", { name: "Places" }).getByRole("button", { name: /^Home/ }).click();
  await expect(w.getByRole("textbox")).toHaveCount(0);
  await w.getByRole("button", { name: /^Downloads/ }).click();
  await expect(w.getByRole("option", { name: /not-saved/ })).toHaveCount(0);
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: files clean ${scene || "(dark)"}`, async ({ page }) => {
    await openFiles(page, scene);
    const w = filesWin(page);
    const scan = async () => expect((await new AxeBuilder({ page }).include("[data-testid=win-files]").analyze()).violations).toEqual([]);
    await scan();
    await w.getByRole("button", { name: /^Downloads/ }).click();
    await w.getByRole("option", { name: /cleanup-tool\.sh/ }).click();
    await w.getByRole("button", { name: "Rename" }).click();
    await scan();
    await w.getByRole("textbox", { name: /New name for/ }).fill("pulse-v2-design.pdf");
    await page.keyboard.press("Enter");
    await scan();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Delete");
    await scan();
    await w.getByRole("button", { name: /^Trash/ }).click();
    await scan();
  });
}

// ---- Reader app (Task 7). ----
const pdfWin = (page: Page) => page.locator("[data-testid=win-pdf]");
const openPdf = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/" + scene);
  await expect(frame(page, "code")).toBeVisible();
  await shellDo(page, "open", "pdf");
  await expect(pdfWin(page).getByRole("heading", { name: "Pulse API v2 migration" })).toBeVisible();
};

test("reader: simulated static pages in a keyboard-reachable region", async ({ page }) => {
  await openPdf(page);
  const w = pdfWin(page);
  await expect(w.getByText(/Simulated document/)).toBeVisible();
  await expect(w.getByRole("heading", { level: 2 })).toHaveCount(3);
  await expect(w.getByRole("img", { name: /gateway/ })).toBeVisible();
  const region = w.getByRole("region", { name: /pulse-v2-design\.pdf/ });
  await region.focus();
  await expect(region).toBeFocused();
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: reader clean ${scene || "(dark)"}`, async ({ page }) => {
    await openPdf(page, scene);
    const { violations } = await new AxeBuilder({ page }).include("[data-testid=win-pdf]").analyze();
    expect(violations).toEqual([]);
  });
}

// ---- Menu, toast, global keys (Task 8). ----
type Sched = { manual(): void; step(ms: number): void };
const menu = (page: Page) => page.getByRole("menu");
const toast = (page: Page) => page.getByRole("status").filter({ hasText: /Not built yet|Simulated/ });
// A viewport point on bare desktop (not on a window, nav or tab list), scanning from the chosen corner.
const freePoint = (page: Page, fromBottomRight = false) =>
  page.evaluate((br) => {
    const w = window.innerWidth, h = window.innerHeight;
    for (let i = 0; i < 40; i++) {
      for (let j = 0; j < 40; j++) {
        const x = br ? w - 6 - i * 20 : 90 + i * 20, y = br ? h - 6 - j * 20 : 60 + j * 20;
        const el = document.elementFromPoint(x, y);
        if (el && el.closest("main[aria-label=Desktop]") && !el.closest("[data-testid^=win-], [role=tablist], a, button, p")) return { x, y };
      }
    }
    throw new Error("no free desktop point");
  }, fromBottomRight);
const rightClick = async (page: Page, fromBottomRight = false) => {
  const p = await freePoint(page, fromBottomRight);
  await page.mouse.click(p.x, p.y, { button: "right" });
};

test("menu: right-click desktop opens it, arrows move, Esc closes and restores focus", async ({ page }) => {
  await openDesktop(page);
  await rightClick(page); // the click focuses the stage, which is where focus returns to
  await expect(menu(page)).toBeVisible();
  const items = menu(page).getByRole("menuitem");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(stage(page)).toBeFocused();
});

test("menu: Esc returns focus to the window tab that opened it", async ({ page }) => {
  await openDesktop(page);
  const origin = tabBtn(page, "Code");
  await origin.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(origin).toBeFocused();
});

test("menu: opening only opens; nothing changes until Enter", async ({ page }) => {
  await openDesktop(page);
  const before = await page.evaluate(() => JSON.stringify((window as unknown as { __shell: Hook }).__shell.getState().sets));
  await rightClick(page);
  await expect(menu(page)).toBeVisible();
  const after = await page.evaluate(() => JSON.stringify((window as unknown as { __shell: Hook }).__shell.getState().sets));
  expect(after).toBe(before);
  await page.keyboard.press("Escape");
});

test("menu: window options by Shift+F10 act through the store; Close is last", async ({ page }) => {
  await openDesktop(page);
  await tabBtn(page, "Code").focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toHaveAccessibleName("Code");
  await expect(menu(page).getByRole("menuitem").last()).toHaveText(/Close window/);
  await menu(page).getByRole("menuitem", { name: /^Maximize/ }).click();
  await expect.poll(async () => (await geo(page, "code")).max).toBe(true);
  await tabBtn(page, "Code").focus();
  await page.keyboard.press("ContextMenu");
  await menu(page).getByRole("menuitem", { name: /^Close window/ }).press("Enter");
  await expect(frame(page, "code")).toHaveCount(0);
});

test("menu: items without an effect say so", async ({ page }) => {
  await openDesktop(page);
  await rightClick(page);
  await menu(page).getByRole("menuitem", { name: /^Clipboard history/ }).click();
  await expect(toast(page)).toContainText("Not built yet (Phase 3)");
});

test("menu: spine right-click opens spine options", async ({ page }) => {
  await openDesktop(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click({ button: "right" });
  await expect(menu(page)).toHaveAccessibleName("Spine");
});

test("menu: native menu stays in editable targets and is blocked elsewhere", async ({ page }) => {
  await openDesktop(page);
  await shellDo(page, "open", "notes");
  const ta = frame(page, "notes").getByRole("textbox");
  await ta.click({ button: "right" });
  await expect(menu(page)).toHaveCount(0);
  const prevented = await page.evaluate(() => {
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 700, clientY: 400 });
    document.querySelector("main[aria-label=Desktop]")!.dispatchEvent(e);
    const t = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.querySelector("textarea")!.dispatchEvent(t);
    return [e.defaultPrevented, t.defaultPrevented];
  });
  expect(prevented).toEqual([true, false]);
});

test("toast: closes after 7 s on the manual scheduler, not before", async ({ page }) => {
  await openDesktop(page);
  await page.evaluate(() => (window as unknown as { __scheduler: Sched }).__scheduler.manual());
  await page.evaluate(() => (window as unknown as { __shell: Hook }).__shell.getState().say("Saved", "Simulated sample toast.", "mint"));
  await expect(toast(page)).toContainText("Saved");
  await page.evaluate(() => (window as unknown as { __scheduler: Sched }).__scheduler.step(6900));
  await expect(toast(page)).toBeVisible();
  await page.evaluate(() => (window as unknown as { __scheduler: Sched }).__scheduler.step(200));
  await expect(toast(page)).toHaveCount(0);
});

test("keys: Esc closes menu, then panel, then toast, one per press", async ({ page }) => {
  await openDesktop(page);
  await tabBtn(page, "Code").focus();
  await shellDo(page, "setPanel", "arrange");
  await rightClick(page); // opening a menu clears any toast, so the toast comes after it
  await expect(menu(page)).toBeVisible();
  await shellDo(page, "say", "Simulated check", "body", "neutral");
  await expect(toast(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(stage(page)).toBeFocused(); // focus is back inside the desktop, so the next Esc counts
  expect(await page.evaluate(() => (window as unknown as { __shell: Hook }).__shell.getState().panel)).toBe("arrange");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => (window as unknown as { __shell: Hook }).__shell.getState().panel)).toBeNull();
  await expect(toast(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toast(page)).toHaveCount(0);
});

test("keys: typing and Esc in a textarea touch no other layer", async ({ page }) => {
  await openDesktop(page);
  await shellDo(page, "open", "notes");
  const ta = frame(page, "notes").getByRole("textbox");
  await ta.click();
  await shellDo(page, "say", "Simulated check", "body", "neutral");
  await ta.press("Escape");
  await expect(toast(page)).toBeVisible();
  await ta.press("Shift+F10");
  await expect(menu(page)).toHaveCount(0);
  await ta.pressSequentially("k");
  await expect(ta).toBeFocused();
});

test("menu: clamps to the stage at scale 1.25", async ({ page }) => {
  await openDesktop(page, 1800, 1125);
  expect(await scaleOf(page)).toBeCloseTo(1.25, 2);
  await rightClick(page, true);
  const m = (await menu(page).boundingBox())!;
  const s = (await stage(page).boundingBox())!;
  expect(m.x).toBeGreaterThanOrEqual(s.x);
  expect(m.y).toBeGreaterThanOrEqual(s.y);
  expect(m.x + m.width).toBeLessThanOrEqual(s.x + s.width);
  expect(m.y + m.height).toBeLessThanOrEqual(s.y + s.height);
  expect(m.width).toBeCloseTo(272 * 1.25, 0);
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: menu open clean ${scene || "(dark)"}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/" + scene);
    await expect(frame(page, "code")).toBeVisible();
    await rightClick(page);
    await expect(menu(page)).toBeVisible();
    await shellDo(page, "say", "Simulated check", "body", "neutral");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

// ---- Arrange panel and restore (Task 9) ----
const note = (page: Page) => page.getByRole("status");
const panel = (page: Page) => page.getByRole("dialog", { name: "Arrange this space" });
const arrangeBtn = (page: Page) => page.getByRole("button", { name: "Arrange windows", exact: true });
const openPanel = async (page: Page) => {
  await openDesktop(page);
  await arrangeBtn(page).click();
  await expect(panel(page)).toBeVisible();
};

test("arrange: Build gives the three frames, toast names the minimized window, panel stays and keeps focus", async ({ page }) => {
  await openPanel(page);
  await expect(panel(page).getByRole("button", { name: /^Build/ })).toBeFocused();
  await shellDo(page, "open", "notes"); // Notes visible, so Build has something to minimize
  await panel(page).getByRole("button", { name: /^Build/ }).click();
  expect(await geo(page, "code")).toMatchObject({ x: 16, y: 16, w: 808, h: 868 });
  expect(await geo(page, "web")).toMatchObject({ x: 840, y: 16, w: 516, h: 488 });
  expect(await geo(page, "term")).toMatchObject({ x: 840, y: 520, w: 516, h: 364 });
  await expect(note(page)).toContainText("Build layout applied");
  await expect(note(page)).toContainText("Notes was minimized");
  await expect(panel(page).getByRole("button", { name: /^Build/ })).toBeFocused();
  await panel(page).getByRole("button", { name: "Undo last arrangement" }).click();
  expect((await geo(page, "code")).x).not.toBe(16);
  await expect(panel(page).getByRole("button", { name: "Nothing to undo" })).toBeFocused();
});

test("arrange: Focus minimizes the focused window's neighbours; focus never falls to body", async ({ page }) => {
  await openPanel(page);
  await panel(page).getByRole("button", { name: /^Focus/ }).click();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("BUTTON");
  await expect(panel(page)).toBeVisible();
});

test("arrange: link two front windows shows the mint edge and moves them together; Unlink undoes", async ({ page }) => {
  await openPanel(page);
  await panel(page).getByRole("button", { name: "Link two front windows" }).click();
  await expect(tabBtn(page, "Code")).toContainText("Linked");
  const [c0, t0, w0] = [await geo(page, "code"), await geo(page, "term"), await geo(page, "web")];
  await shellDo(page, "nudge", "code", 20, 10);
  expect(await geo(page, "term")).toMatchObject({ x: t0.x + 20, y: t0.y + 10 });
  expect(await geo(page, "code")).toMatchObject({ x: c0.x + 20, y: c0.y + 10 });
  expect(await geo(page, "web")).toMatchObject({ x: w0.x, y: w0.y });
  // The active window's top edge is --hi; the linked mint edge is the 3 px bar on its leading side.
  const bar = await frame(page, "code").locator('[data-linked="true"]').evaluate((e) => {
    const probe = document.createElement("i");
    probe.style.color = "var(--mint)";
    document.body.append(probe);
    const mint = getComputedStyle(probe).color;
    probe.remove();
    return [getComputedStyle(e, "::before").backgroundColor, mint];
  });
  expect(bar[0]).toBe(bar[1]);
  await panel(page).getByRole("button", { name: "Unlink windows" }).click();
  await expect(tabBtn(page, "Code")).not.toContainText("Linked");
});

test("arrange: linking is unavailable with fewer than two windows and says why", async ({ page }) => {
  await openPanel(page);
  for (const a of ["web", "term", "notes"]) await shellDo(page, "close", a);
  const link = panel(page).getByRole("button", { name: "Link two front windows" });
  await expect(link).toHaveAttribute("aria-disabled", "true");
  await expect(panel(page)).toContainText("Linking needs two open windows");
  await link.click({ force: true });
  expect((await geo(page, "code")).x).toBe(36);
  await expect(link).toBeFocused();
});

test("arrange: save layout and load it back; nothing saved says so; simulated label is visible", async ({ page }) => {
  await openPanel(page);
  await expect(panel(page)).toContainText("nothing is saved to disk");
  await expect(panel(page).getByRole("button", { name: "No saved layout yet" })).toHaveAttribute("aria-disabled", "true");
  await panel(page).getByRole("button", { name: "Save layout" }).click();
  await panel(page).getByRole("button", { name: /^Build/ }).click();
  await panel(page).getByRole("button", { name: "Restore saved layout" }).click();
  expect((await geo(page, "code")).x).toBe(36);
});

test("arrange: Esc closes the panel and focus returns to the Spine button; menu entry opens it", async ({ page }) => {
  await openPanel(page);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(arrangeBtn(page)).toBeFocused();
  await rightClick(page);
  await menu(page).getByRole("menuitem", { name: "Arrange this space…" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
});

test("arrange: keyboard only, Tab stays in a sane order from Done to Undo", async ({ page }) => {
  await openDesktop(page);
  await arrangeBtn(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("button", { name: /^Build/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note(page)).toContainText("Build layout applied");
  const names: string[] = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    names.push(await page.evaluate(() => document.activeElement?.textContent?.slice(0, 6) ?? ""));
  }
  expect(names).toEqual(["Review", "FocusO", "Link t", "Save l"]);
});

test("scene=arrange opens the panel on the Build layout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=arrange");
  await expect(panel(page)).toBeVisible();
  expect(await geo(page, "code")).toMatchObject({ x: 16, y: 16, w: 808, h: 868 });
});

test("restore: windows land +55 ms apart on the manual scheduler and the toast lists what is missing", async ({ page }) => {
  await openDesktop(page);
  await page.evaluate(() => (window as unknown as { __scheduler: Sched }).__scheduler.manual());
  await shellDo(page, "restore", "dev", 1);
  await expect(note(page)).toContainText("Restored with 1 missing: Before refactor");
  await expect(note(page)).toContainText("Branch preview server");
  expect((await geo(page, "code")).x).toBe(36);
  await page.evaluate(() => (window as unknown as { __scheduler: Sched }).__scheduler.step(110));
  expect(await geo(page, "code")).toMatchObject({ x: 24, y: 36, w: 820, h: 680 });
});

for (const scene of ["", "?scene=light"]) {
  test(`axe: arrange panel open clean ${scene || "(dark)"}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/" + scene);
    await expect(frame(page, "code")).toBeVisible();
    await arrangeBtn(page).click();
    await expect(panel(page)).toBeVisible();
    await shellDo(page, "say", "Simulated check", "body", "neutral");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

// ---- Phase 0 carry-overs (Task 10). ----
const storedTheme = (theme: string) => JSON.stringify({ v: 1, theme, motion: "on", transparency: "on", scale: 100 });

for (const [theme, url] of [["light", "/"], ["dark", "/?scene=light"]] as const) {
  test(`pre-paint: stored ${theme} at ${url} is light before any bundle runs`, async ({ page }) => {
    await page.goto("/");
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, storedTheme(theme)]);
    await page.route("**/_next/**/*.js*", (r) => r.abort()); // only the inline script can set the theme now
    await page.goto(url, { waitUntil: "domcontentloaded" });
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
    (page as Page & { problems: string[] }).problems.length = 0; // the aborted bundles log load errors
  });

  test(`pre-paint: stored ${theme} at ${url} never shows dark while hydrating, no hydration errors`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(([k, v]) => {
      localStorage.setItem(k, v);
      const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
      new MutationObserver((list) => {
        for (const m of list) if (m.target === document.documentElement) seen.push(document.documentElement.dataset.theme ?? "unset");
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-theme"] });
    }, [KEY, storedTheme(theme)]);
    await page.goto(url);
    await page.waitForFunction(() => "__shell" in window);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((t) => t !== "light")).toEqual([]);
  });
}

test("amber token is the same inside a window; Reduce transparency drops the ambient shadow", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const body = page.locator('[data-active="true"][data-linked]').first();
  const read = () => body.evaluate((e) => [getComputedStyle(e).getPropertyValue("--amb"), getComputedStyle(document.documentElement).getPropertyValue("--amb"), getComputedStyle(e).boxShadow]);
  const [inside, root, shadow] = await read();
  expect(inside).toBe(root);
  expect(shadow).toContain("48px");
  await page.evaluate(() => (document.documentElement.dataset.transparency = "off"));
  await expect.poll(async () => (await read())[2]).not.toContain("48px");
});

// ---- Phase 1 final review. ----
test("workspaces: windows stay mounted, state survives and same-app windows are separate", async ({ page }) => {
  await openTerm(page);
  const cmd = page.getByRole("textbox", { name: "Terminal command" });
  await cmd.fill("npm test");
  await cmd.press("Enter");
  await shellDo(page, "open", "notes");
  const text = () => frame(page, "notes").getByRole("textbox");
  await text().fill("devpulse only");
  const node = (await frame(page, "code").elementHandle())!;
  await wsTab(page, "Thesis").click();
  await expect(text()).not.toHaveValue("devpulse only");
  await text().fill("thesis only");
  // Open the apps that carry ids in more than one workspace, then check no id repeats.
  for (const a of ["files", "code", "pdf", "web"]) await shellDo(page, "open", a);
  await wsTab(page, "Demo reel").click();
  for (const a of ["web", "code", "pdf", "files"]) await shellDo(page, "open", a);
  const dupes = await page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  });
  expect(dupes).toEqual([]);
  await wsTab(page, "DevPulse").click();
  await expect(text()).toHaveValue("devpulse only");
  await expect(page.getByRole("log", { name: "Terminal output" })).toContainText("tests/pulse.test.ts:18");
  expect(await page.evaluate(([a, b]) => a === b, [node, (await frame(page, "code").elementHandle())!] as const)).toBe(true);
});

for (const [verb, app, label] of [["Close", "notes", "Notes"], ["Minimize", "web", "Browser"]] as const) {
  test(`workspaces: ${verb} then an immediate switch acts on the workspace it was clicked in`, async ({ page }) => {
    await openDesktop(page);
    await shellDo(page, "open", app); // Notes and Browser also exist in Thesis
    await page.evaluate((name) => {
      document.querySelector<HTMLElement>(`[data-testid^="win-"] button[aria-label="${name}"]`)!.click();
      (window as unknown as { __shell: Hook }).__shell.getState().setSpace("study");
    }, `${verb} ${label}`);
    const read = () =>
      page.evaluate((a) => {
        const s = (window as unknown as { __shell: Hook }).__shell.getState();
        return [s.sets.dev, s.sets.study].map((set) => set.find((w) => w.app === a)?.min ?? "gone");
      }, app);
    await expect.poll(read).toEqual([verb === "Close" ? "gone" : true, false]);
    await expect(frame(page, app)).toBeVisible();
  });
}

test("drag far left leaves 120 px of the tab on stage and the mouse can bring it back", async ({ page }) => {
  await openDesktop(page);
  // Grab near the tab's right end and stop short of the left snap zone, so the frame goes as far left as it can.
  const start = (await frame(page, "code").locator("[data-wintab]").boundingBox())!;
  const from = { x: start.x + start.width - 6, y: start.y + start.height - 4 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(100, from.y, { steps: 5 });
  await page.mouse.up();
  const b = (await frame(page, "code").locator("[data-wintab]").boundingBox())!;
  expect(Math.round(b.x + b.width - 68)).toBe(120);
  const x = (await geo(page, "code")).x;
  const grab = { x: 68 + 120 - 6, y: b.y + b.height - 4 }; // bare tab right of the Close button
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 400, grab.y, { steps: 5 });
  await page.mouse.up();
  expect((await geo(page, "code")).x).toBe(x + 400);
});

test("toast: the status region is mounted before any toast and is not replaced", async ({ page }) => {
  await openDesktop(page);
  const region = page.locator("[role=status][data-toast]");
  await expect(region).toBeAttached();
  const h = (await region.elementHandle())!;
  await shellDo(page, "say", "Simulated check", "body", "neutral");
  await expect(region).toContainText("Simulated check");
  await shellDo(page, "closeToast");
  await expect(region).toHaveText("");
  expect(await h.evaluate((e) => e.isConnected)).toBe(true);
});

for (const scene of ["", "?scene=light"]) {
  test(`reader: third diagram box uses --hi, not amber, with 4.5:1 text ${scene || "(dark)"}`, async ({ page }) => {
    await openPdf(page, scene);
    const got = await pdfWin(page).getByRole("img", { name: /gateway/ }).evaluate((svg) => {
      const label = [...svg.querySelectorAll("text")].find((t) => t.textContent === "Pulse v2")!;
      const box = svg.querySelectorAll("path")[2];
      const rgb = (c: string) => c.match(/[\d.]+/g)!.slice(0, 3).map(Number);
      const lum = (c: string) => rgb(c).reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4), 0);
      const probe = document.createElement("i");
      probe.style.color = "var(--hi)";
      svg.parentElement!.append(probe);
      const hi = getComputedStyle(probe).color;
      probe.remove();
      const [fill, ink] = [getComputedStyle(box).fill, getComputedStyle(label).fill];
      const [a, b] = [lum(fill), lum(ink)].sort((x, y) => y - x);
      return { fill, hi, ratio: (a + 0.05) / (b + 0.05) };
    });
    expect(got.fill).toBe(got.hi);
    expect(got.ratio).toBeGreaterThanOrEqual(4.5);
  });
}

test("arrange: undo is off after closing a window or switching workspace", async ({ page }) => {
  await openPanel(page);
  const undoOff = () => expect(panel(page).getByRole("button", { name: "Nothing to undo" })).toBeVisible();
  await panel(page).getByRole("button", { name: /^Build/ }).click();
  await shellDo(page, "close", "term");
  await undoOff();
  await shellDo(page, "restore", "reel", 0); // undone from its toast or History, not from here
  await arrangeBtn(page).click();
  await undoOff();
  await panel(page).getByRole("button", { name: /^Build/ }).click();
  await shellDo(page, "setSpace", "dev");
  await undoOff();
});

for (const control of ["Minimize", "Close"] as const) {
  test(`reopening a window during its ${control.toLowerCase()} animation keeps it open`, async ({ page }) => {
    await openDesktop(page);
    await page.evaluate(async (c) => {
      document.querySelector<HTMLElement>(`[aria-label="${c} Terminal"]`)!.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      (window as unknown as { __shell: { getState(): { open(a: string): void } } }).__shell.getState().open("term");
    }, control);
    await page.waitForTimeout(500); // longer than the 300 ms fallback
    await expect(page.getByTestId("win-term")).toHaveAttribute("data-min", "false");
  });
}

test("guide: linked from the desktop, explains the AI rules, links back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(page.getByRole("heading", { name: "Using MOSAIC OS" })).toBeVisible();
  await expect(page.getByText("Read above, change below.")).toBeVisible();
  await page.getByRole("link", { name: "Back to the desktop" }).click();
  await expect(stage(page)).toBeVisible();
});

test("guide: screenshots have alt text, a capture date, and load", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/guide");
  await expect(page.getByText(/Captured \d{4}-\d{2}-\d{2} from this prototype/)).toBeVisible();
  const imgs = page.locator("figure img");
  expect(await imgs.count()).toBeGreaterThanOrEqual(10);
  for (const img of await imgs.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect(img).toHaveAttribute("alt", /.{10,}/);
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  }
});

for (const theme of ["dark", "light"] as const) {
  test(`guide: axe clean in ${theme}`, async ({ page }) => {
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), ["mosaic.system.v1", JSON.stringify({ v: 1, theme, motion: "off", transparency: "off", scale: 100 })]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/guide");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
