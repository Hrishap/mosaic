import { describe, expect, it } from "vitest";
import { INITIAL } from "./fixtures";
import { children, inTrash, move, newFolder, pathOf, rename, restore, revert, trash, type FilesState, type Outcome } from "./filesEngine";

const ok = (o: Outcome): Extract<Outcome, { ok: true }> => {
  if (!o.ok) throw new Error(o.error);
  return o;
};
const find = (s: FilesState, parent: string, name: string) => children(s, parent).find((n) => n.name === name)!;

describe("rename", () => {
  it("renames and keeps the id", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const o = ok(rename(INITIAL, f.id, "  tidy.sh "));
    expect(o.state.nodes[f.id].name).toBe("tidy.sh");
    expect(o.event?.kind).toBe("rename");
  });
  it("rejects a same-name sibling with a clear message", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const o = rename(INITIAL, f.id, "pulse-v2-design.pdf");
    expect(o).toEqual({ ok: false, error: "There is already something called “pulse-v2-design.pdf” here." });
  });
  it("rejects empty, whitespace and slash names", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    for (const bad of ["", "   "]) expect(rename(INITIAL, f.id, bad)).toEqual({ ok: false, error: "A name cannot be empty." });
    expect(rename(INITIAL, f.id, "a/b")).toEqual({ ok: false, error: "A name cannot contain “/”." });
  });
  it("same name is a no-op: same state, no event", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const o = ok(rename(INITIAL, f.id, " cleanup-tool.sh "));
    expect(o.state).toBe(INITIAL);
    expect(o.event).toBeUndefined();
  });
  it("refuses roots and items in Trash", () => {
    expect(rename(INITIAL, "home", "x").ok).toBe(false);
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const t = ok(trash(INITIAL, f.id)).state;
    expect(rename(t, f.id, "x").ok).toBe(false);
  });
  it("does not mutate the input", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    rename(INITIAL, f.id, "other");
    expect(INITIAL.nodes[f.id].name).toBe("cleanup-tool.sh");
  });
});

describe("trash and restore", () => {
  it("moves to Trash, says it is reversible, and restores in place", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const t = ok(trash(INITIAL, f.id));
    expect(children(t.state, "downloads").some((n) => n.id === f.id)).toBe(false);
    expect(children(t.state, "trash").map((n) => n.id)).toEqual([f.id]);
    expect(t.message).toMatch(/reversible/i);
    expect(t.event?.kind).toBe("trash");
    const r = ok(restore(t.state, f.id));
    expect(children(r.state, "downloads").some((n) => n.id === f.id)).toBe(true);
    expect(r.state.nodes[f.id].trashedFrom).toBeUndefined();
    expect(r.event?.kind).toBe("restore");
  });
  it("there is no permanent delete: trashing inside Trash is refused", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const t = ok(trash(INITIAL, f.id)).state;
    const o = trash(t, f.id);
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.error).toMatch(/permanent delete is not available/i);
  });
  it("refuses to trash Home or Trash, and restore of a non-trashed item", () => {
    expect(trash(INITIAL, "home").ok).toBe(false);
    expect(trash(INITIAL, "trash").ok).toBe(false);
    expect(restore(INITIAL, find(INITIAL, "downloads", "cleanup-tool.sh").id).ok).toBe(false);
  });
  it("restore renames when the old name is taken", () => {
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const t = ok(trash(INITIAL, f.id)).state;
    const nf = ok(newFolder(t, "downloads"));
    const made = ok(rename(nf.state, nf.id!, "cleanup-tool.sh"));
    const r = ok(restore(made.state, f.id));
    expect(r.state.nodes[f.id].name).toBe("cleanup-tool.sh 2");
  });
  it("restores to Home when the original folder is itself in Trash", () => {
    const sub = ok(newFolder(INITIAL, "downloads"));
    const inner = ok(newFolder(sub.state, sub.id!));
    const a = ok(trash(inner.state, inner.id!)).state; // inner into Trash, from sub
    const b = ok(trash(a, sub.id!)).state; // sub into Trash
    expect(inTrash(b, sub.id!)).toBe(true);
    const r = ok(restore(b, inner.id!));
    expect(r.state.nodes[inner.id!].parent).toBe("home");
    expect(pathOf(r.state, inner.id!)).toBe("~/untitled folder");
  });
});

describe("new folder naming", () => {
  it("untitled folder, then 2, 3 ... skipping taken numbers", () => {
    let s = INITIAL;
    const names: string[] = [];
    for (let i = 0; i < 3; i++) {
      const o = ok(newFolder(s, "docs"));
      s = o.state;
      names.push(s.nodes[o.id!].name);
    }
    expect(names).toEqual(["untitled folder", "untitled folder 2", "untitled folder 3"]);
  });
  it("skips a taken number and fills gaps first", () => {
    let s = ok(newFolder(INITIAL, "docs")).state; // untitled folder
    const two = ok(newFolder(s, "docs"));
    s = ok(rename(two.state, two.id!, "untitled folder 3")).state; // 2 is free again
    const n = ok(newFolder(s, "docs"));
    expect(n.state.nodes[n.id!].name).toBe("untitled folder 2");
    const n2 = ok(newFolder(n.state, "docs"));
    expect(n2.state.nodes[n2.id!].name).toBe("untitled folder 4");
  });
  it("is refused in Trash and in missing folders", () => {
    expect(newFolder(INITIAL, "trash").ok).toBe(false);
    expect(newFolder(INITIAL, "nope").ok).toBe(false);
  });
});

describe("events", () => {
  it("name the node acted on and carry a title and a detail for history", () => {
    const o = ok(newFolder(INITIAL, "docs"));
    expect(o.event).toMatchObject({ kind: "new-folder", id: o.id, title: "Created folder “untitled folder”", detail: "~/Projects/devpulse/docs" });
    for (const q of [rename(INITIAL, "f1", "a.sh"), trash(INITIAL, "f1")]) expect(ok(q).event?.id).toBe("f1");
    expect(ok(restore(ok(trash(INITIAL, "f1")).state, "f1")).event?.id).toBe("f1");
  });
});

describe("revert", () => {
  const stale = (name: string) => ({ ok: false, error: `“${name}” has changed since. Nothing was undone.` });
  const back = (s: FilesState, o: Outcome) => revert(s, ok(o).event!);

  it("renames back only while the name is unchanged", () => {
    const r1 = ok(rename(INITIAL, "f1", "a.sh"));
    const u = ok(back(r1.state, r1));
    expect(u.state.nodes.f1.name).toBe("cleanup-tool.sh");
    expect(u.event).toBeUndefined();
    const r2 = ok(rename(r1.state, "f1", "b.sh"));
    expect(back(r2.state, r1)).toEqual(stale("b.sh"));
    expect(back(ok(trash(r1.state, "f1")).state, r1)).toEqual(stale("a.sh"));
  });
  it("refuses to rename back onto a name taken since", () => {
    const r = ok(rename(INITIAL, "f1", "a.sh"));
    const other = ok(rename(r.state, "f2", "cleanup-tool.sh"));
    expect(back(other.state, r)).toEqual(stale("a.sh"));
  });
  it("restores a trashed item only while it is still in Trash", () => {
    const t = ok(trash(INITIAL, "f1"));
    expect(ok(back(t.state, t)).state.nodes).toEqual(INITIAL.nodes);
    expect(back(ok(restore(t.state, "f1")).state, t)).toEqual(stale("cleanup-tool.sh"));
  });
  it("refuses to restore under another name or in another folder", () => {
    const t = ok(trash(INITIAL, "f1"));
    expect(back(ok(rename(t.state, "f2", "cleanup-tool.sh")).state, t)).toEqual(stale("cleanup-tool.sh"));
    const f = ok(trash(INITIAL, "f9"));
    expect(back(ok(trash(f.state, "docs")).state, f)).toEqual(stale("auth-sketch.md"));
  });
  it("compares with what the entry recorded, not with where the item was trashed from last", () => {
    const a = ok(trash(INITIAL, "f9"));
    const b = ok(trash(a.state, "docs"));
    const c = ok(restore(b.state, "f9")); // its folder is in Trash, so it lands in Home
    const undoneB = ok(back(ok(back(c.state, c)).state, b));
    expect(back(undoneB.state, a)).toEqual(stale("auth-sketch.md"));
    const again = ok(trash(c.state, "f9")); // trashed again, now from Home
    expect(back(ok(back(again.state, b)).state, a)).toEqual(stale("auth-sketch.md"));
  });
  it("refuses to undo a trash of an item that came back under another name", () => {
    const a = ok(trash(INITIAL, "f1"));
    const taken = ok(rename(a.state, "f2", "cleanup-tool.sh"));
    const c = ok(restore(taken.state, "f1")); // "cleanup-tool.sh 2"
    expect(back(ok(trash(c.state, "f1")).state, a)).toEqual(stale("cleanup-tool.sh 2"));
  });
  it("refuses to undo a restore or a new folder once the item is renamed", () => {
    const r = ok(restore(ok(trash(INITIAL, "f1")).state, "f1"));
    expect(back(ok(rename(r.state, "f1", "a.sh")).state, r)).toEqual(stale("a.sh"));
    const n = ok(newFolder(INITIAL, "docs"));
    expect(back(ok(rename(n.state, n.id!, "plans")).state, n)).toEqual(stale("plans"));
  });
  it("moves a restored item back to Trash only while it is where it was restored", () => {
    const r = ok(restore(ok(trash(INITIAL, "f1")).state, "f1"));
    expect(ok(back(r.state, r)).state.nodes.f1.parent).toBe("trash");
    expect(back(ok(trash(r.state, "f1")).state, r)).toEqual(stale("cleanup-tool.sh"));
    expect(back(ok(trash(r.state, "downloads")).state, r)).toEqual(stale("cleanup-tool.sh"));
    expect(back(ok(rename(r.state, "downloads", "In")).state, r)).toEqual(stale("cleanup-tool.sh"));
  });
  it("moves a new folder to Trash only while it is empty and untrashed", () => {
    const n = ok(newFolder(INITIAL, "docs"));
    expect(ok(back(n.state, n)).state.nodes[n.id!].parent).toBe("trash");
    expect(back(ok(newFolder(n.state, n.id!)).state, n)).toEqual(stale("untitled folder"));
    expect(back(ok(trash(n.state, n.id!)).state, n)).toEqual(stale("untitled folder"));
    expect(back(ok(trash(n.state, "docs")).state, n)).toEqual(stale("untitled folder"));
    expect(back(INITIAL, n)).toEqual(stale("untitled folder"));
  });
});

describe("move", () => {
  const moved = () => ok(move(INITIAL, "f4", "design"));

  it("moves into a folder and records where from and to", () => {
    const o = moved();
    expect(pathOf(o.state, "f4")).toBe("~/Projects/devpulse/design/login-flow-v3.png");
    expect(o.event).toEqual({ kind: "move", id: "f4", name: "login-flow-v3.png", title: "Moved login-flow-v3.png", detail: "Downloads → ~/Projects/devpulse/design/", before: "~/Downloads", after: "~/Projects/devpulse/design" });
    expect(INITIAL.nodes.f4.parent).toBe("downloads");
  });
  it("never renames or overwrites a same name at the destination", () => {
    const taken = ok(rename(INITIAL, "f8", "login-flow-v3.png")).state;
    expect(move(taken, "f4", "design")).toEqual({ ok: false, error: "There is already something called “login-flow-v3.png” in design." });
  });
  it("refuses roots, items in Trash, and folders that cannot take the item", () => {
    for (const [id, to] of [["home", "design"], ["trash", "design"], ["nope", "design"], ["f4", "nope"], ["f4", "f8"], ["f4", "trash"], ["f4", "downloads"], ["projects", "projects"], ["projects", "design"]])
      expect(move(INITIAL, id, to).ok).toBe(false);
    expect(move(ok(trash(INITIAL, "f4")).state, "f4", "design").ok).toBe(false);
    expect(move(ok(trash(INITIAL, "design")).state, "f4", "design").ok).toBe(false);
  });
  it("revert puts it back", () => {
    const o = moved();
    const u = ok(revert(o.state, o.event!));
    expect(u.state.nodes).toEqual(INITIAL.nodes);
    expect(u.event).toBeUndefined();
  });
  it("revert is refused once renamed, moved on, the name is taken, or the old folder is gone", () => {
    const o = moved();
    const refused = (s: FilesState, name = "login-flow-v3.png") => expect(revert(s, o.event!)).toEqual({ ok: false, error: `“${name}” has changed since. Nothing was undone.` });
    refused(ok(rename(o.state, "f4", "a.png")).state, "a.png");
    refused(ok(move(o.state, "f4", "docs")).state);
    refused(ok(trash(o.state, "f4")).state);
    refused(ok(rename(o.state, "f1", "login-flow-v3.png")).state);
    refused(ok(trash(o.state, "downloads")).state);
  });
});
