import { describe, expect, it } from "vitest";
import { move, rename, trash, type Outcome } from "../../apps/files/filesEngine";
import { INITIAL } from "../../apps/files/fixtures";
import { initialSets, snapshots, type SpaceId } from "../../shell/fixtures";
import { EMPTY_HEADING, KINDS, search as engine, strength, type Live } from "./engine";

const LIVE: Live = { fixed: false, ran: false, snaps: snapshots(), sets: initialSets(), readable: () => true };
const search = (query: string, fs: typeof INITIAL, current: SpaceId, live: Partial<Live> = {}) => engine(query, fs, current, { ...LIVE, ...live });
const one = (name: string, live: Partial<Live> = {}) => search(name, INITIAL, "dev", live).find((r) => r.name === name)!;
const body = (name: string, live: Partial<Live> = {}) => {
  const p = one(name, live).preview;
  return p.type === "image" ? "" : p.body;
};

const state = (o: Outcome) => {
  if (!o.ok) throw new Error(o.error);
  return o.state;
};
const named = (query: string, fs = INITIAL) => search(query, fs, "dev").map((r) => r.name);

describe("search", () => {
  it("scores a name match 4, a contents match 3, a partial match 2, best first", () => {
    expect(search("pulse", INITIAL, "dev")[0].score).toBe(4);
    expect(search("getpulse", INITIAL, "dev")[0]).toMatchObject({ name: "pulse.ts", score: 3 });
    expect(search("snapshot", INITIAL, "dev")).toEqual([]);
    expect(search("code", INITIAL, "dev").map((r) => r.score)).toEqual([3, 3]);
    expect(search("docu", INITIAL, "dev").find((r) => r.name === "pulse-v2-design.pdf")?.score).toBe(3);
    expect(search("apps", INITIAL, "dev").map((r) => r.score)).toEqual([2, 2]);
    const scores = search("pulse", INITIAL, "dev").map((r) => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("drops files Memory may not read, and keeps Apps and Spaces", () => {
    const readable = (path: string) => !path.startsWith("~/Projects/devpulse/tests") && !path.startsWith("~/Downloads");
    const names = search("", INITIAL, "dev", { readable }).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["pulse.ts", "Terminal", "DevPulse"]));
    for (const gone of ["pulse.test.ts", "login-flow-v3.png", "pulse-v2-design.pdf", "pulse-api-notes.md"]) expect(names).not.toContain(gone);
    const none = search("", INITIAL, "dev", { readable: () => false });
    expect(none.map((r) => r.kind).sort()).toEqual(["Apps", "Spaces"]);
    // nor is an unreadable file named inside another result
    expect(JSON.stringify(search("", INITIAL, "dev", { readable, fixed: true }))).not.toContain("pulse.test.ts");
  });

  it("needs every word, ignoring case", () => {
    expect(search("LOGIN  Screenshot", INITIAL, "dev")[0]).toMatchObject({ name: "login-flow-v3.png", path: "~/Downloads/login-flow-v3.png" });
    expect(search("zzz", INITIAL, "dev")).toEqual([]);
    expect(search("pulse zzz", INITIAL, "dev")).toEqual([]);
  });

  it("follows the files tree: moved, renamed, trashed", () => {
    const moved = state(move(INITIAL, "f4", "design"));
    expect(search("login screenshot", moved, "dev")[0].path).toBe("~/Projects/devpulse/design/login-flow-v3.png");
    expect(named("screenshot", state(rename(INITIAL, "f4", "signin.png")))).toEqual(["signin.png"]);
    expect(named("login screenshot", state(trash(INITIAL, "f4")))).toEqual([]);
    // trashing a parent folder hides what is inside it
    expect(named("auth sketch", state(trash(INITIAL, "docs")))).toEqual([]);
  });

  it("opens each item with what can really show it", () => {
    const all = search("", INITIAL, "dev");
    const target = (name: string) => all.find((r) => r.name === name)?.target;
    expect(target("pulse.ts")).toEqual({ app: "code", codeFile: "pulse.ts" });
    expect(target("pulse.test.ts")).toEqual({ app: "code", codeFile: "pulse.test.ts" });
    expect(target("Standup, Fri 27 Nov")).toEqual({ app: "notes" });
    expect(target("pulse-v2-design.pdf")).toEqual({ app: "pdf" });
    expect(target("Terminal")).toEqual({ app: "term" });
    expect(target("DevPulse")).toEqual({ spaces: true });
    expect(target("login-flow-v3.png")).toEqual({ reveal: "f4" });
    expect(target("pulse-api-notes.md")).toEqual({ reveal: "f5" });
    expect(target("auth-sketch.md")).toEqual({ reveal: "f9" });
    expect(all.filter((r) => r.nodeId).map((r) => r.nodeId).sort()).toEqual(["f2", "f4", "f5", "f9"]);
  });

  it("shows everything but Thesis for an empty query, each with a path and a reason", () => {
    const all = search("  ", INITIAL, "dev");
    expect(all).toHaveLength(9);
    expect(all.some((r) => r.name === "Thesis" || r.name === "Safe Space")).toBe(false);
    expect(all.every((r) => r.score === 3 && r.why === "Used with DevPulse recently")).toBe(true);
    for (const r of [...all, ...search("thesis", INITIAL, "dev")]) {
      expect(r.path).not.toBe("");
      expect(r.why).not.toBe("");
    }
    expect(named("thesis")).toEqual(["Thesis"]);
  });

  it("finds Safe Space for a typed query only, never in the empty list or under a kind chip of its own", () => {
    expect(search("sandbox", INITIAL, "dev")[0]).toMatchObject({ name: "Safe Space", kind: "Apps", path: "Application", context: "For untrusted files", target: { app: "safe" } });
    expect(named("safe")).toContain("Safe Space");
    expect(named("")).not.toContain("Safe Space");
    expect(KINDS).not.toContain("Safe Space");
  });

  it("words the kinds and strength", () => {
    expect(KINDS).toEqual(["All", "Code", "Documents", "Notes", "Screenshots", "Apps", "Spaces"]);
    expect(strength(4, true)).toBe("Strong: the name matches");
    expect(strength(3, true)).toBe("Related: contents match");
    expect(strength(3, false)).toBe("Related to DevPulse work");
    expect(strength(2, true)).toBe("Possible: partial match");
  });

  it("names DevPulse for an empty query in every workspace", () => {
    expect(EMPTY_HEADING).toBe("Close to what you are doing in DevPulse");
    for (const space of ["dev", "study", "reel"] as const) {
      const all = search("", INITIAL, space);
      expect(all.every((r) => r.why === "Used with DevPulse recently")).toBe(true);
      expect(all.some((r) => r.name === "Thesis")).toBe(false);
    }
  });

  it("describes the failing test before the fix", () => {
    expect(one("pulse.test.ts")).toMatchObject({ why: "Line 18 still expects the /v1 path.", context: "Related to the 2 failing tests" });
    expect(search("pulse failing", INITIAL, "dev")[0].name).toBe("pulse.test.ts");
    expect(body("pulse.test.ts")).toContain("/v1/repos/r1/pulse");
    expect(body("Terminal")).toBe("devpulse ❯ npm test\nTests  46 passed · 2 failed");
  });

  it("says edited and not yet run after the fix", () => {
    const live = { fixed: true };
    expect(one("pulse.test.ts", live)).toMatchObject({ why: "pulse.test.ts:18 now requests /v2.", context: "The test was edited. It has not been run yet." });
    expect(body("pulse.test.ts", live)).toContain("/v2/repos/r1/pulse");
    expect(body("pulse.test.ts", live)).not.toContain("/v1");
    expect(body("Terminal", live)).toBe("devpulse ❯ npm test\nTests  46 passed · 2 failed\nThis run is from before pulse.test.ts was edited.");
    expect(one("Terminal", live).context).toBe("Running in DevPulse. The last run is from before the edit.");
    expect(search("pulse failing", INITIAL, "dev", live)).toEqual([]);
    expect(search("pulse test v1", INITIAL, "dev", live)).toEqual([]);
    expect(search("pulse test v2", INITIAL, "dev", live).map((r) => r.name)).toContain("pulse.test.ts");
  });

  it("says 48 passed after the run", () => {
    const live = { fixed: true, ran: true };
    expect(one("pulse.test.ts", live).context).toBe("The tests have run: 48 passed.");
    expect(one("Terminal", live).context).toBe("Running in DevPulse. The tests have run: 48 passed.");
    expect(body("Terminal", live)).toBe("devpulse ❯ npm test\nTests  48 passed   1.84s");
  });

  it("claims a running or open window only when DevPulse has one", () => {
    expect(one("Terminal").context).toBe("Running in DevPulse");
    expect(one("pulse.ts").context).toBe("Open in DevPulse now");
    const sets = { ...initialSets(), dev: [], study: initialSets().dev };
    expect(one("Terminal", { sets }).context).toBe("A command line");
    expect(one("Terminal", { sets, fixed: true, ran: true }).context).toBe("The tests have run: 48 passed.");
    expect(one("pulse.ts", { sets }).context).toBe("Part of the DevPulse project");
  });

  it("reads workspace snapshots as they are now", () => {
    expect(one("DevPulse")).toMatchObject({ path: "Workspace · saved Today 14:12", context: "3 snapshots" });
    expect(body("DevPulse")).toBe("Last saved with: Browser, Terminal, Code, Notes.\nSnapshots: Current, Before refactor, Friday standup.");
    expect(one("Thesis")).toMatchObject({ path: "Workspace · saved Wed 25 Nov 21:10", context: "1 snapshot" });
    const snaps = snapshots();
    snaps.study.push({ name: "Saved 14:21", when: "Today, just now", missing: [], wins: [] });
    expect(one("Thesis", { snaps })).toMatchObject({ path: "Workspace · saved Today, just now", context: "2 snapshots" });
    expect(body("Thesis", { snaps })).toBe("Last saved with: no windows.\nSnapshots: Current, Saved 14:21.");
  });
});
