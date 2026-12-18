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
    expect(h).not.toContain("Fail<");
    expect(h).not.toContain("Go to Review");
    expect(h).toContain("Pass");
  });
});
