import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { useRooms } from "../../features/rooms/store";
import { Tests } from "./Tests";

const PULSE = "src/api/pulse.ts";
const html = () => {
  const s = useRooms.getState();
  return renderToStaticMarkup(<Tests r={s.rooms.find((x) => x.id === s.sel)!} />);
};

describe("tests tab", () => {
  beforeEach(() => useRooms.getState().load("roomconflict"));

  it("before any file is accepted shows the base branch result", () => {
    const h = html();
    expect(h).toContain("No file accepted yet");
    expect(h).toContain("nothing was run");
    expect(h).toContain("pulse · requests the pulse");
    expect(h).toContain('data-ok="false"');
    expect(h).toContain("Fail");
  });

  it("shows what each agent reported: out lines for a task with a result, a fallback for one without", () => {
    const s = useRooms.getState();
    const r = s.rooms.find((x) => x.id === s.sel)!;
    const withRun = { ...r.tasks[0], st: "done" as const, tests: { by: "npm test", passed: 3, failed: 1, skipped: 0, out: ["✓ builds", "✗ pulse fails"] } };
    const none = { ...r.tasks[1], st: "done" as const, tests: null, denied: [] };
    const h = renderToStaticMarkup(<Tests r={{ ...r, tasks: [withRun, none] }} />);
    expect(h).toContain("✓ builds");
    expect(h).toContain("✗ pulse fails");
    expect(h).toContain("3 ✓  1 ✕  0 –");
    expect(h).toContain("Reported no test result");
  });

  it("with the first agent's pulse.ts the failing row shows its output, who to blame, and Fail", () => {
    const s = useRooms.getState();
    expect(s.review("pick", PULSE, "t1")).toBe(true);
    const h = html();
    expect(h).toContain("pulse · requests the pulse");
    expect(h).toContain("received &quot;/v2/repos/r1/pulse&quot;");
    expect(h).toContain("Fail");
    expect(h).toContain("Go to Review");
    expect(h).toContain("Line coverage");
  });

  it("with the second agent's pulse.ts every row passes", () => {
    useRooms.getState().review("pick", PULSE, "t2");
    useRooms.getState().review("acceptRest");
    const h = html();
    expect(h).not.toContain('data-ok="false"');
    expect(h).not.toContain("Go to Review");
    expect(h).toContain("Pass");
  });
});
