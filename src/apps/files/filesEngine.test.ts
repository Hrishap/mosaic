import { describe, expect, it, vi } from "vitest";
import { INITIAL } from "./fixtures";
import { children, deliver, inTrash, newFolder, pathOf, rename, restore, trash, type FilesEvent, type FilesState, type Outcome } from "./filesEngine";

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

describe("onLog", () => {
  it("fires once per rename, trash, restore and new folder, never for failures or no-ops", () => {
    const log = vi.fn<(e: FilesEvent) => void>();
    const f = find(INITIAL, "downloads", "cleanup-tool.sh");
    const r = ok(deliver(rename(INITIAL, f.id, "a.sh"), log));
    const t = ok(deliver(trash(r.state, f.id), log));
    const b = ok(deliver(restore(t.state, f.id), log));
    deliver(newFolder(b.state, "docs"), log);
    expect(log.mock.calls.map((c) => c[0].kind)).toEqual(["rename", "trash", "restore", "new-folder"]);
    deliver(rename(INITIAL, f.id, ""), log);
    deliver(rename(INITIAL, f.id, "cleanup-tool.sh"), log);
    expect(log).toHaveBeenCalledTimes(4);
  });
  it("events carry a title and a detail for history", () => {
    const log = vi.fn<(e: FilesEvent) => void>();
    deliver(newFolder(INITIAL, "docs"), log);
    expect(log.mock.calls[0][0]).toMatchObject({ kind: "new-folder", title: "Created folder “untitled folder”", detail: "~/Projects/devpulse/docs" });
  });
});
