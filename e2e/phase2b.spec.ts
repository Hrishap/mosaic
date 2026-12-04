import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type Hooks = {
  __project: { getState(): { setFixed(v: boolean): void } };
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
