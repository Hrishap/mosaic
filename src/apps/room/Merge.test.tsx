import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filesOf, projectsOf, testsOf } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Merge } from "./Merge";
import { Summary } from "./Summary";

const html = () => { const s = useRooms.getState(); return renderToStaticMarkup(<Merge r={s.rooms.find((x) => x.id === s.sel)!} />); };
const count = (h: string, s: string) => h.split(s).length - 1;

describe("integration tab", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { setTimeout: () => 1, clearTimeout: () => {} }); // the 2.2 s merge timer never fires here
    useRooms.getState().load("roommerge");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps Confirm disabled until the box is ticked, and says what it cannot undo", () => {
    expect(html()).toMatch(/<button[^>]*disabled[^>]*>Confirm simulated merge/);
    expect(html()).toContain("simulated");
    expect(html()).not.toContain(">Undo merge<"); // no button before the merge exists
    expect(html()).toContain("Only Undo merge on the summary");
    expect(html()).toContain("Merge fails (demo)");
    useRooms.getState().review("confirmBox");
    expect(html()).not.toMatch(/<button[^>]*disabled[^>]*>Confirm simulated merge/);
  });

  it("shows no risk checkbox when tests pass", () => {
    expect(html()).not.toContain("I know a test fails");
  });

  it("asks to accept the risk when a test fails, and blocks Preview until it is", () => {
    useRooms.getState().load("roomtests");
    const h = html();
    expect(h).toContain("Tests failed");
    expect(h).toContain("I know a test fails");
    expect(h).toMatch(/<button[^>]*disabled[^>]*>Preview merge/);
    useRooms.getState().review("risk");
    expect(html()).not.toMatch(/<button[^>]*disabled[^>]*>Preview merge/);
  });

  it("offers no Preview while a conflict is unresolved, and names the file", () => {
    useRooms.getState().load("roomconflict");
    const h = html();
    expect(h).toContain("Conflict unresolved");
    expect(h).toContain("src/api/pulse.ts needs your choice.");
    expect(h).toMatch(/<button[^>]*disabled[^>]*>Preview merge/);
  });

  it("offers no Preview when nothing is accepted", () => {
    useRooms.getState().load("review");
    const s = useRooms.getState();
    useRooms.setState({ rooms: s.rooms.map((r) => (r.id === s.sel ? { ...r, review: {} } : r)) });
    expect(html()).toMatch(/<button[^>]*disabled[^>]*>Preview merge/);
  });

  it("names the unfinished tasks in a stopped room's preview", () => {
    const s = useRooms.getState();
    useRooms.setState({ rooms: s.rooms.map((r) => (r.id === s.sel ? { ...r, phase: "stopped", tasks: r.tasks.map((t, i) => (i === 0 ? { ...t, st: "stopped" as const } : t)) } : r)) });
    const h = html();
    expect(h).toContain("Left unfinished");
    expect(h).toContain("(stopped)");
  });

  it("shows the Summary with Undo merge once for a merged room, closed or not", () => {
    useRooms.getState().load("roomsummary");
    expect(count(html(), ">Undo merge<")).toBe(1);
    expect(html()).toContain("Save room summary");
    expect(html()).toContain("Close room");
    expect(html()).toContain("simulated");
    const s = useRooms.getState();
    useRooms.setState({ rooms: s.rooms.map((r) => (r.id === s.sel ? { ...r, closed: true } : r)) });
    expect(count(html(), ">Undo merge<")).toBe(1);
  });

  it("shows the working copies and the console, with its caption, snapshot and skipped files", () => {
    const h = html();
    expect(h).toContain("Working copies");
    expect(h).toContain("Base branch");
    expect(h).toContain('role="log"');
    expect(h).toContain("drawn by MOSAIC, no command runs");
    expect(h).toContain("snapshot   feat/api-v2 @ 8c1f2e4");
    expect(h).toContain("skip       src/api/legacyScore.ts");
    expect(h).toContain("Open");
  });

  it("Confirm starts the merge: a merging status, nothing earlier", () => {
    const s = useRooms.getState();
    expect(s.review("merge")).toBe(false); // box not ticked
    expect(useRooms.getState().rooms.find((r) => r.id === s.sel)!.merge.stage).toBe("preview");
    s.review("confirmBox");
    expect(useRooms.getState().review("merge")).toBe(true);
    const h = html();
    expect(h).toContain("Merging (simulated)");
    expect(h).toContain("merging…");
    expect(h).toContain('<p role="status">');
  });

  it("a failed merge says so and offers Preview merge again", () => {
    const s = useRooms.getState();
    useRooms.setState({ rooms: s.rooms.map((r) => (r.id === s.sel ? { ...r, merge: { ...r.merge, stage: "failed" as const } } : r)) });
    const h = html();
    expect(h).toContain("Merge failed");
    expect(h).toContain("The base branch moved while merging (simulated)");
    expect(h).toContain("error      base branch moved");
    expect(h).toMatch(/<button(?![^>]*disabled)[^>]*>Preview merge/);
  });

  it("a closed, unmerged room cannot be previewed", () => {
    const s = useRooms.getState();
    useRooms.setState({ rooms: s.rooms.map((r) => (r.id === s.sel ? { ...r, phase: "closed" as const, closed: true, merge: { ...r.merge, stage: "none" as const } } : r)) });
    expect(html()).toMatch(/<button[^>]*disabled[^>]*>Preview merge/);
  });

  it("Undo merge asks first, in the page; confirming goes back to review", () => {
    useRooms.getState().load("roomsummary");
    const s = useRooms.getState();
    const r = s.rooms.find((x) => x.id === s.sel)!;
    expect(renderToStaticMarkup(<Summary r={r} files={filesOf(projectsOf(s.projects), r)} tests={testsOf(r, filesOf(projectsOf(s.projects), r))} />)).not.toContain("Confirm undo merge");
    expect(useRooms.getState().review("undoMerge")).toBe(true);
    expect(useRooms.getState().rooms.find((x) => x.id === s.sel)!.phase).not.toBe("merged");
  });
});
