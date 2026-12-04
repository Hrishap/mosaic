import { describe, expect, it } from "vitest";
import { APP_BODY } from "../../shell/appBody";
import ReaderApp from "./App";
import { FILE, PAGES } from "./fixtures";

describe("reader", () => {
  it("is registered for the pdf window", () => expect(APP_BODY.pdf).toBe(ReaderApp));
  it("has the three design pages", () => {
    expect(FILE).toBe("pulse-v2-design.pdf");
    expect(PAGES.map((p) => p.title)).toEqual(["Pulse API v2 migration", "What changes", "Rollout"]);
    for (const p of PAGES) expect(p.p1 && p.p2).toBeTruthy();
  });
});
