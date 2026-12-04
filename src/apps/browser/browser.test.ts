import { describe, expect, it } from "vitest";
import { APP_BODY } from "../../shell/appBody";
import BrowserApp from "./App";
import { areaPath, chartPoints, H, linePath, scoreState, summary, W } from "./derive";
import { CHECKS, DAYS, SCORES, TABS } from "./fixtures";

describe("browser derivations", () => {
  it("is registered for the web window", () => expect(APP_BODY.web).toBe(BrowserApp));
  it("maps score to a text state", () => {
    expect(scoreState(86)).toBe("Healthy");
    expect(scoreState(80)).toBe("Healthy");
    expect(scoreState(79)).toBe("Watch");
    expect(scoreState(60)).toBe("Watch");
    expect(scoreState(59)).toBe("Failing");
  });
  it("fixture ends at 86 over 7 days", () => {
    expect(SCORES.at(-1)).toBe(86);
    expect(DAYS).toHaveLength(SCORES.length);
  });
  it("chart points span the box and a higher score is higher up", () => {
    const p = chartPoints([0, 100]);
    expect(p).toEqual([[0, H], [W, 0]]);
    expect(linePath(p)).toBe(`M0 ${H}L${W} 0`);
    expect(areaPath(p).endsWith(`L${W} ${H}L0 ${H}Z`)).toBe(true);
  });
  it("summary names the range and values", () => expect(summary(DAYS, SCORES)).toBe("Pulse score from Sat 21 to Fri 27: 58 rising to 86"));
  it("tabs and checks agree with the Code/Terminal story", () => {
    expect(TABS.map((t) => t.name)).toEqual(["DevPulse · Overview", "Pulse API v2"]);
    expect(CHECKS[0].name).toBe("Build on feat/api-v2");
    expect(CHECKS[1].detail).toBe("2 failing");
  });
});
