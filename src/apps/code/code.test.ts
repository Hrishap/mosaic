import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { APP_BODY } from "../../shell/appBody";
import { BANNER, FILES, STATUS, project, text } from "./fixtures";
import { openFile, goToBanner } from "./highlight";

describe("code app data", () => {
  // The window wraps the editor, which stays underneath while a session file is shown.
  it("is registered for the code window", () => expect(renderToStaticMarkup(createElement(APP_BODY.code))).toContain("Simulated: read-only sample project"));
  it("banner target line really requests /v1", () => {
    expect(text("pulse.test.ts", BANNER.line)).toContain("/v1/");
    expect(BANNER.text).toBe("pulse.test.ts:18 still requests /v1");
  });
  it("pulse.ts default line requests /v2", () => expect(text("pulse.ts", 12)).toContain("/v2/"));
  it("agrees with the terminal story", () => {
    expect(STATUS).toBe("feat/api-v2 · 3 changed · 2 failing");
    expect(FILES.filter((f) => f.badge === "M")).toHaveLength(3);
  });
});

describe("line highlight logic", () => {
  it("opening a file highlights its default line", () => {
    expect(openFile("pulse.ts")).toEqual({ file: "pulse.ts", line: 12 });
    expect(openFile("pulse.test.ts")).toEqual({ file: "pulse.test.ts", line: 18 });
  });
  it("go to line switches file and moves the highlight to 18", () => {
    expect(goToBanner()).toEqual({ file: "pulse.test.ts", line: 18 });
  });
});

describe("after the test fix", () => {
  const p = project(true);
  it("line 18 requests /v2", () => expect(text("pulse.test.ts", 18, p.source)).toBe("      '/v2/repos/r1/pulse',"));
  it("counts pulse.test.ts as modified and claims no test result", () => {
    expect(p.files.map((f) => f.badge).filter(Boolean)).toEqual(["M", "M", "M", "M"]);
    expect(p.files.find((f) => f.name === "pulse.test.ts")?.badge).toBe("M");
    expect(p.banner.detail).toContain("not been run");
    expect(p.status).toBe("feat/api-v2 · 4 changed · test edited, not yet run");
    expect(p.passed).toBe(false);
  });
  it("says the tests passed once they have run", () => {
    const r = project(true, true);
    expect(r.banner.detail).toBe("The tests have run: 48 passed.");
    expect(r.status).toBe("feat/api-v2 · 4 changed · 48 passed");
    expect(r.passed).toBe(true);
    expect(r.source).toBe(p.source);
  });
  it("leaves the unfixed project alone", () => {
    expect(project(false).status).toBe(STATUS);
    expect(project(false, true).status).toBe(STATUS);
    expect(text("pulse.test.ts", 18)).toContain("/v1/");
  });
});
