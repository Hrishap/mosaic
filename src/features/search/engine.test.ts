import { describe, expect, it } from "vitest";
import { move, rename, trash, type Outcome } from "../../apps/files/filesEngine";
import { INITIAL } from "../../apps/files/fixtures";
import { emptyHeading, KINDS, search, strength } from "./engine";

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
    expect(search("apps", INITIAL, "dev").map((r) => r.score)).toEqual([2]);
    const scores = search("pulse", INITIAL, "dev").map((r) => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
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
    expect(all.every((r) => r.score === 3 && r.why === "Used with this space recently")).toBe(true);
    for (const r of [...all, ...search("thesis", INITIAL, "dev")]) {
      expect(r.path).not.toBe("");
      expect(r.why).not.toBe("");
    }
    expect(named("thesis")).toEqual(["Thesis"]);
  });

  it("words the kinds, strength and empty heading", () => {
    expect(KINDS).toEqual(["All", "Code", "Documents", "Notes", "Screenshots", "Apps", "Spaces"]);
    expect(strength(4, true)).toBe("Strong: the name matches");
    expect(strength(3, true)).toBe("Related: contents match");
    expect(strength(3, false)).toBe("Related to what you are doing");
    expect(strength(2, true)).toBe("Possible: partial match");
    expect(emptyHeading("study")).toBe("Close to what you are doing in Thesis");
  });
});
