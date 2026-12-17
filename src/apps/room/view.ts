// The values every room screen shows for a task. Source: design/source/Desktop.dc.html (rmView). Pure.
import { AGENTS } from "../../features/agents/fixtures";
import { diffCount, filesOf, taskFiles, type Project, type Room, type TaskState } from "../../features/rooms/engine";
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
