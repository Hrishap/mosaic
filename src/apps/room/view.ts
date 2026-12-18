// The values every room screen shows for a task. Source: design/source/Desktop.dc.html (rmView). Pure.
import { AGENTS } from "../../features/agents/fixtures";
import { diffCount, filesOf, taskFiles, type Project, type Room, type RoomFile, type TaskState } from "../../features/rooms/engine";
import { baseOf, scriptFor } from "../../features/rooms/scripts";

export const WORD: Record<TaskState, string> = { queued: "Queued", working: "Working", waiting: "Approval required", paused: "Paused", stopped: "Stopped", failed: "Failed", done: "Completed" };
export const TONE: Record<TaskState, string> = { queued: "--mu", working: "--mint", waiting: "--amb", paused: "--mu", stopped: "--mu", failed: "--red", done: "--mint" };
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function taskViews(projects: Record<string, Project>, r: Room) {
  const room = filesOf(projects, r);
  return r.tasks.map((t, index) => {
    const script = scriptFor(r.project, t);
    const stages: { name: string; from: number; to: number }[] = [];
    script.steps.forEach((x, i) => {
      const last = stages.at(-1);
      if (last && last.name === x.stage) last.to = i + 1;
      else stages.push({ name: x.stage, from: i, to: i + 1 });
    });
    const current = script.steps[Math.min(t.i, script.steps.length - 1)];
    const files = taskFiles(r.project, t).map((f) => ({
      ...f,
      ...diffCount(f.st === "A" ? null : baseOf(r.project, f.path), f.after),
      overlap: (room.find((x) => x.path === f.path)?.props ?? []).filter((p) => p.tid !== t.id).map((p) => AGENTS[p.agent].name),
    }));
    const waits = r.tasks.filter((q) => t.deps.includes(q.id) && q.st !== "done");
    const stage = t.st === "done" ? "Completed" : t.st === "queued" ? (waits.length ? "Waiting for " + waits.map((q) => AGENTS[q.agent].name).join(", ") : "Queued") : t.st === "working" ? current.stage : WORD[t.st];
    return {
      ...t,
      n: index + 1,
      name: AGENTS[t.agent].name,
      colour: `var(${AGENTS[t.agent].tone})`,
      state: WORD[t.st],
      tone: TONE[t.st],
      stage,
      stages,
      steps: script.steps.length,
      op: t.st === "working" ? current.op : t.last || "Not started",
      files,
      relevant: t.files,
      add: files.reduce((n, f) => n + f.add, 0),
      del: files.reduce((n, f) => n + f.del, 0),
      need: t.st === "waiting" ? script.steps[t.i]?.need : undefined,
      wait: waits.map((q) => q.id),
      summary: t.st === "done" ? script.summary : "",
      duration: t.mins ? `${t.mins} min` : "—",
      dir: `${projects[r.project].dir}.worktrees/${t.branch.replace("agent/", "")}`,
      commits: script.steps.slice(0, t.i).filter((x) => x.files.length).length,
    };
  });
}
export type TaskView = ReturnType<typeof taskViews>[number];

export type DiffRow = { mark: "" | "+" | "−"; a: number | null; b: number | null; text: string };

/** A unified diff by longest common subsequence; null means the file does not exist on that side. */
export function diffRows(from: string[] | null | undefined, to: string[] | null | undefined): DiffRow[] {
  const x = from ?? [], y = to ?? [], n = x.length, m = y.length;
  const d = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i][j] = x[i] === y[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const rows: DiffRow[] = [];
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && x[i] === y[j]) { rows.push({ mark: "", a: i + 1, b: j + 1, text: x[i] }); i++; j++; }
    else if (i < n && (j >= m || d[i + 1][j] >= d[i][j + 1])) { rows.push({ mark: "−", a: i + 1, b: null, text: x[i] }); i++; }
    else { rows.push({ mark: "+", a: null, b: j + 1, text: y[j] }); j++; }
  }
  return rows;
}

/** Review lists. Source: design/source/RoomReview.dc.html (sections, headline, totals, progress). Pure. */
export const REVIEW_WORD = { none: "Not reviewed", accepted: "Accepted", rejected: "Rejected", changes: "Needs changes", conflict: "Conflict unresolved", open: "Conflict unresolved" } as const;
export const REVIEW_MARK = { none: "○", accepted: "✓", rejected: "✕", changes: "↺", conflict: "!", open: "!" } as const;

export function reviewSections(files: RoomFile[]): { title: string; files: RoomFile[] }[] {
  const by = (...s: string[]) => files.filter((f) => s.includes(f.state));
  return [
    { title: "Conflicts", files: by("conflict", "open") }, { title: "Not reviewed", files: by("none") },
    { title: "Accepted", files: by("accepted") }, { title: "Rejected and needs changes", files: by("rejected", "changes") },
  ].filter((s) => s.files.length);
}

export function reviewHeadline(files: RoomFile[]): string {
  return `${count(files.length, "file")} from ${count(new Set(files.flatMap((f) => f.props.map((p) => p.agent))).size, "agent")}`;
}

export function reviewTotals(files: RoomFile[]): string {
  const sum = (k: "add" | "del") => files.reduce((n, f) => n + f[k], 0);
  return `+${sum("add")} −${sum("del")} · ${count(files.filter((f) => f.conflict).length, "conflict")}`;
}

export function reviewProgress(files: RoomFile[]): string {
  const n = (...s: string[]) => files.filter((f) => s.includes(f.state)).length, open = n("conflict", "open");
  return `${n("accepted")} accepted · ${n("rejected")} rejected · ${n("changes")} need changes · ${n("none")} not reviewed${open ? ` · ${open} unresolved` : ""}`;
}
