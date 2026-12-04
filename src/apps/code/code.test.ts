import { describe, expect, it } from "vitest";
import { APP_BODY } from "../../shell/appBody";
import CodeApp from "./App";
import { BANNER, FILES, STATUS, text } from "./fixtures";
import { openFile, goToBanner } from "./highlight";

describe("code app data", () => {
  it("is registered for the code window", () => expect(APP_BODY.code).toBe(CodeApp));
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
