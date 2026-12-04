// Pure in-memory file tree. Nothing here touches a real file system. Every function returns a new state.
export type FileNode = {
  id: string;
  name: string;
  kind: "dir" | "file";
  parent: string | null;
  when: string;
  size: string;
  trashedFrom?: string; // set only while parent === "trash"
};
export type FilesState = { nodes: Record<string, FileNode>; next: number };
// `id` is the node acted on, `name` its name as the change left it. For a rename, before/after are names; for a move, folder paths; otherwise places (new-folder: after is the name).
export type FilesEvent = { kind: "rename" | "move" | "trash" | "restore" | "new-folder"; id: string; name: string; title: string; detail: string; before: string; after: string };
export type Outcome =
  | { ok: true; state: FilesState; message: string; event?: FilesEvent; id?: string }
  | { ok: false; error: string };

export const HOME = "home";
export const TRASH = "trash";

export const children = (s: FilesState, id: string): FileNode[] =>
  Object.values(s.nodes)
    .filter((n) => n.parent === id)
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));

export function inTrash(s: FilesState, id: string): boolean {
  let n: FileNode | undefined = s.nodes[id];
  while (n && n.id !== TRASH) n = n.parent ? s.nodes[n.parent] : undefined;
  return !!n;
}

export function pathOf(s: FilesState, id: string): string {
  if (id === TRASH) return "~/.local/share/Trash";
  const n = s.nodes[id];
  return n ? (n.parent ? `${pathOf(s, n.parent)}/${n.name}` : n.name) : "";
}

// base, then "base 2", "base 3" ... the first free one.
export function uniqueName(base: string, taken: string[]): string {
  let name = base;
  for (let i = 2; taken.includes(name); i++) name = `${base} ${i}`;
  return name;
}

const fail = (error: string): Outcome => ({ ok: false, error });
const names = (s: FilesState, parent: string) => children(s, parent).map((n) => n.name);
const isRoot = (id: string) => id === HOME || id === TRASH;
const NO_PERMANENT = "Permanent delete is not available here: nothing in Trash can be erased. Use Restore.";

export function rename(s: FilesState, id: string, raw: string): Outcome {
  const n = s.nodes[id];
  if (!n || isRoot(id)) return fail("This item cannot be renamed.");
  if (n.parent === TRASH) return fail("Items in Trash cannot be renamed. Restore it first.");
  const name = raw.trim();
  if (!name) return fail("A name cannot be empty.");
  if (name.includes("/")) return fail("A name cannot contain “/”.");
  if (name === n.name) return { ok: true, state: s, message: `“${name}” keeps its name.` };
  if (children(s, n.parent!).some((x) => x.id !== id && x.name === name)) return fail(`There is already something called “${name}” here.`);
  return {
    ok: true,
    state: { ...s, nodes: { ...s.nodes, [id]: { ...n, name } } },
    message: `Renamed “${n.name}” to “${name}”.`,
    event: { kind: "rename", id, name, title: `Renamed “${n.name}”`, detail: pathOf(s, n.parent!), before: n.name, after: name },
  };
}

// Never renames or overwrites: a taken name at the destination is a refusal.
export function move(s: FilesState, id: string, to: string): Outcome {
  const n = s.nodes[id];
  if (!n || isRoot(id) || inTrash(s, id)) return fail("This item cannot be moved.");
  const dir = s.nodes[to];
  let up: FileNode | undefined = dir;
  while (up && up.id !== id) up = up.parent ? s.nodes[up.parent] : undefined;
  if (dir?.kind !== "dir" || inTrash(s, to) || to === n.parent || up) return fail("This item cannot be moved there.");
  if (names(s, to).includes(n.name)) return fail(`There is already something called “${n.name}” in ${dir.name}.`);
  const before = pathOf(s, n.parent!);
  const after = pathOf(s, to);
  return {
    ok: true,
    state: { ...s, nodes: { ...s.nodes, [id]: { ...n, parent: to } } },
    message: `Moved “${n.name}” to ${after}.`,
    event: { kind: "move", id, name: n.name, title: `Moved ${n.name}`, detail: `${s.nodes[n.parent!].name} → ${after}/`, before, after },
  };
}

export function trash(s: FilesState, id: string): Outcome {
  const n = s.nodes[id];
  if (!n || isRoot(id)) return fail("This item cannot be moved to Trash.");
  if (inTrash(s, id)) return fail(NO_PERMANENT);
  const from = pathOf(s, n.parent!);
  return {
    ok: true,
    state: { ...s, nodes: { ...s.nodes, [id]: { ...n, parent: TRASH, trashedFrom: n.parent! } } },
    message: `Moved “${n.name}” to Trash. This is reversible: Undo, or Restore from Trash.`,
    event: { kind: "trash", id, name: n.name, title: `Moved “${n.name}” to Trash`, detail: from, before: from, after: "Trash" },
  };
}

export function restore(s: FilesState, id: string): Outcome {
  const n = s.nodes[id];
  if (!n || n.parent !== TRASH) return fail("Only items in Trash can be restored.");
  const back = n.trashedFrom && s.nodes[n.trashedFrom] && !inTrash(s, n.trashedFrom) ? n.trashedFrom : HOME;
  const name = uniqueName(n.name, names(s, back));
  const rest = { ...n };
  delete rest.trashedFrom;
  const to = pathOf(s, back);
  return {
    ok: true,
    state: { ...s, nodes: { ...s.nodes, [id]: { ...rest, parent: back, name } } },
    message: `Restored “${name}” to ${to}.${name !== n.name ? ` “${n.name}” was already there, so it was renamed.` : ""}`,
    event: { kind: "restore", id, name, title: `Restored “${name}” from Trash`, detail: to, before: "Trash", after: to },
  };
}

export function newFolder(s: FilesState, parent: string): Outcome {
  if (!s.nodes[parent] || inTrash(s, parent)) return fail("New folders cannot be made here.");
  const name = uniqueName("untitled folder", names(s, parent));
  const id = `n${s.next}`;
  const at = pathOf(s, parent);
  return {
    ok: true,
    id,
    state: { nodes: { ...s.nodes, [id]: { id, name, kind: "dir", parent, when: "Today", size: "" } }, next: s.next + 1 },
    message: `Created “${name}”. Type a name and press Enter.`,
    event: { kind: "new-folder", id, name, title: `Created folder “${name}”`, detail: at, before: "No folder", after: name },
  };
}

// Reverses one recorded change, only while the item is as that change left it. Returns no event: an undo is not a new change.
export function revert(s: FilesState, e: FilesEvent): Outcome {
  const n = s.nodes[e.id];
  const stale = fail(`“${n?.name ?? e.name}” has changed since. Nothing was undone.`);
  if (!n || n.name !== e.name) return stale; // renamed since
  let o: Outcome = stale;
  if (e.kind === "rename") {
    o = rename(s, e.id, e.before);
  } else if (e.kind === "trash") {
    o = restore(s, e.id);
    // An undo puts the item back exactly where this entry took it from, under the same name.
    if (o.ok && (pathOf(o.state, o.state.nodes[e.id].parent!) !== e.before || o.state.nodes[e.id].name !== e.name)) o = stale;
  } else if (e.kind === "restore") {
    if (n.parent && pathOf(s, n.parent) === e.after) o = trash(s, e.id);
  } else if (e.kind === "move") {
    const back = Object.values(s.nodes).find((d) => d.kind === "dir" && !inTrash(s, d.id) && pathOf(s, d.id) === e.before);
    if (back && n.parent && pathOf(s, n.parent) === e.after) o = move(s, e.id, back.id);
  } else if (!inTrash(s, e.id) && children(s, e.id).length === 0) {
    o = trash(s, e.id);
  }
  return o.ok ? { ok: true, state: o.state, message: "Undone. Nothing else was touched." } : stale;
}
