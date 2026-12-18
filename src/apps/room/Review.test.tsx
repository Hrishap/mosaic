import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { filesOf, projectsOf } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Conflict } from "./Conflict";

// The conflict scene: DevPulse, with src/api/pulse.ts changed differently by two agents and nothing chosen.
const open = () => {
  useRooms.getState().load("roomconflict");
  const s = useRooms.getState();
  const r = s.rooms.find((x) => x.id === s.sel)!;
  return { r, f: filesOf(projectsOf(s.projects), r).find((x) => x.conflict)! };
};

describe("conflict resolution", () => {
  beforeEach(() => useRooms.getState().load("roomconflict"));

  it("lists both agents' versions as radios and has no password field", () => {
    const { r, f } = open();
    const html = renderToStaticMarkup(<Conflict r={r} f={f} locked={false} />);
    expect(html.match(/type="radio"/g)).toHaveLength(f.props.length + 1); // each agent, and Leave unresolved
    expect(html).toContain("Claude Code’s version");
    expect(html).toContain("Codex’s version");
    expect(html).toContain("Nothing is chosen");
    expect(html).not.toContain('type="password"');
  });

  it("offers no choice once the review is closed", () => {
    const { r, f } = open();
    expect(renderToStaticMarkup(<Conflict r={r} f={f} locked />)).not.toContain('type="radio"');
  });

  it("a pick resolves the conflict; markers in a manual edit are refused with the store's message", () => {
    const { f } = open();
    expect(useRooms.getState().review("saveManual", f.path, "<<<<<<< a\nx\n=======\ny\n>>>>>>> b")).toBe(false);
    expect(useRooms.getState().err).toBe("Remove the conflict markers before saving.");
    expect(useRooms.getState().review("pick", f.path, f.props[0].tid)).toBe(true);
    const s = useRooms.getState();
    expect(filesOf(projectsOf(s.projects), s.rooms.find((x) => x.id === s.sel)!).find((x) => x.path === f.path)).toMatchObject({ chosen: f.props[0].tid, state: "accepted" });
  });
});
