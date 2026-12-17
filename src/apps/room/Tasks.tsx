"use client";

// Source: design/source/RoomTasks.dc.html. The task list, one task's instructions and agent, and adding a task.
import { useState, type FormEvent, type ReactNode } from "react";
import type { AgentId } from "../../features/agents/engine";
import { AGENTS } from "../../features/agents/fixtures";
import { useAgents } from "../../features/agents/store";
import { PRIORITIES, type Room } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "../hub/AgentTile";
import hub from "../hub/Hub.module.css";
import { agentVar } from "./Overview";
import css from "./Room.module.css";
import type { TaskView } from "./view";

const PICKS: AgentId[] = ["claude", "codex", "gemini"];
const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const data = new FormData(e.currentTarget);
  return (name: string) => String(data.get(name) ?? "");
};

function Seg({ on, label, children, ...rest }: { on: boolean; label?: string; disabled?: boolean; onClick(): void; children: ReactNode }) {
  return <button type="button" className={css.seg} aria-pressed={on} aria-label={label} {...rest}>{children}</button>;
}

function AddTask({ r, tasks, close }: { r: Room; tasks: TaskView[]; close: () => void }) {
  const s = useRooms();
  const ready = useAgents((a) => a.st);
  const agents = PICKS.filter((a) => ready[a] === "ready");
  const [agent, setAgent] = useState<AgentId>(agents[0] ?? "claude");
  const [deps, setDeps] = useState<string[]>([]);
  return (
    <form className={css.editor} aria-label="Add a task" onSubmit={(e) => { const get = form(e); if (s.act("addTask", { agent, title: get("title"), text: get("text"), priority: "Normal", deps })) close(); }}>
      <h2 className={css.h1}>Add a task</h2>
      <div className={css.row}>{agents.map((a) => <Seg key={a} on={agent === a} label={`Give new task to ${AGENTS[a].name}`} onClick={() => setAgent(a)}>{AGENTS[a].name}</Seg>)}</div>
      <label className={css.field}>New task title<input type="text" name="title" /></label>
      <label className={css.field}>New task instructions<textarea name="text" rows={4} /></label>
      {!!r.tasks.length && (
        <div className={css.row}>
          <span className={css.mu}>Starts after</span>
          {tasks.map((t) => <Seg key={t.id} on={deps.includes(t.id)} onClick={() => setDeps(deps.includes(t.id) ? deps.filter((d) => d !== t.id) : [...deps, t.id])}>{deps.includes(t.id) ? "✓" : "+"} Task {t.n}: {t.title}</Seg>)}
        </div>
      )}
      <div className={css.row}><Button variant="primary" type="submit">Add task</Button><Button size={32} onClick={close}>Cancel</Button></div>
    </form>
  );
}

function Detail({ t, tasks, locked }: { t: TaskView; tasks: TaskView[]; locked: boolean }) {
  const s = useRooms();
  const ready = useAgents((a) => a.st);
  const [editing, setEditing] = useState(false);
  const facts = [["Objective", t.text], ["Expected output", t.expect || "Not stated"], ["Relevant files", t.relevant || "None named"], ["Project context", t.context.join(", ") || "None selected"], ["Status", `${t.stage} · ${t.op}`]];
  const act = (text: string, name: "pause" | "resume" | "stopTask" | "retry", off: boolean, primary = false) =>
    <Button size={32} variant={primary ? "primary" : "default"} disabled={off || locked} onClick={() => s.act(name, t.id)}>{text}</Button>;
  return (
    <>
      <div className={css.line}><AgentTile id={t.agent} size={40} /><div className={css.grow}><h2 className={css.h1}>{t.title}</h2><p className={css.mu}>Task {t.n} · {t.name} · {t.state}</p></div></div>
      <div className={css.row}>
        <Button size={32} disabled={locked} onClick={() => setEditing(true)}>Edit instructions</Button>
        {t.st === "paused" ? act("Resume", "resume", false, true) : act("Pause", "pause", !["working", "waiting", "queued"].includes(t.st))}
        {act("Stop", "stopTask", !["working", "waiting", "queued", "paused"].includes(t.st))}
        {act("Retry", "retry", !["failed", "stopped", "done"].includes(t.st))}
      </div>
      {editing ? (
        <form className={css.editor} aria-label="Edit instructions" onSubmit={(e) => { const get = form(e); if (s.act("editTask", t.id, { title: get("title"), text: get("text"), expect: get("expect"), priority: get("priority") })) setEditing(false); }}>
          <label className={css.field}>Task title<input type="text" name="title" defaultValue={t.title} autoFocus /></label>
          <label className={css.field}>Instructions<textarea name="text" rows={4} defaultValue={t.text} /></label>
          <label className={css.field}>Expected output<input type="text" name="expect" defaultValue={t.expect} /></label>
          <label className={css.field}>Priority<select name="priority" defaultValue={t.priority} className={hub.select}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></label>
          <div className={css.row}><Button variant="primary" type="submit">Save instructions</Button><Button size={32} onClick={() => setEditing(false)}>Cancel</Button></div>
        </form>
      ) : (
        <dl className={css.facts3}>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      )}
      <h3 className={css.h2}>Assigned agent</h3>
      <div className={css.row}>{PICKS.filter((a) => ready[a] === "ready" || a === t.agent).map((a) => <Seg key={a} on={a === t.agent} label={`Assign to ${AGENTS[a].name}`} disabled={locked} onClick={() => s.act("reassign", t.id, a)}>{AGENTS[a].name}</Seg>)}</div>
      <h3 className={css.h2}>Depends on</h3>
      <div className={css.row}>
        {tasks.filter((o) => o.id !== t.id).map((o) => <Seg key={o.id} on={t.deps.includes(o.id)} label={`Task ${t.n} depends on task ${o.n}`} disabled={locked} onClick={() => s.act("toggleTaskDep", t.id, o.id)}>{t.deps.includes(o.id) ? "✓" : "+"} Task {o.n}: {o.title}</Seg>)}
        {tasks.length < 2 && <span className={css.mu}>No other task to depend on.</span>}
      </div>
      <h3 className={css.h2}>Changed files</h3>
      {!t.files.length && <p className={css.mu}>None yet.</p>}
      {t.files.map((f) => (
        <button key={f.path} type="button" className={css.changed} aria-label={`Inspect ${f.path}`} onClick={() => s.openSession(t.id, "changes", f.path)}>
          <strong>{f.st}</strong><span className={css.grow}>{f.path}</span><span className={css.mu}>+{f.add} −{f.del}</span>
        </button>
      ))}
      <h3 className={css.h2}>Output summary</h3>
      <p>{t.summary || (t.st === "failed" ? t.error : "Not finished yet. A summary appears when the task completes.")}</p>
      <div className={css.row}><Button size={32} onClick={() => s.openSession(t.id)}>Inspect output</Button></div>
    </>
  );
}

export function Tasks({ r, tasks }: { r: Room; tasks: TaskView[] }) {
  const locked = r.phase === "merged" || r.phase === "closed";
  const [sel, setSel] = useState<string>();
  const [adding, setAdding] = useState(!r.tasks.length && !locked);
  const t = tasks.find((q) => q.id === sel) ?? tasks[0];
  const pick = (id: string) => { setSel(id); setAdding(false); useRooms.setState({ err: "", msg: "" }); };
  return (
    <div className={css.split}>
      <div className={css.taskList}>
        <div className={css.listHead}><h2>Tasks <span className={css.mu}>{tasks.length}</span></h2><Button size={32} disabled={locked} onClick={() => setAdding(true)}>+ Add a task</Button></div>
        <div className={css.rowsScroll}>
          {!tasks.length && <p className={css.mu}>No tasks yet.</p>}
          {tasks.map((q) => (
            <div key={q.id}>
              {!!q.deps.length && <p className={css.depends}>↳ Depends on {q.deps.map((d) => tasks.find((x) => x.id === d)).map((x) => x && `Task ${x.n}: ${x.title}`).join(" and ")}</p>}
              <button type="button" className={css.taskRow} aria-pressed={!adding && q.id === t?.id} style={agentVar(q.colour)} onClick={() => pick(q.id)}>
                <span className={css.num2}>{q.n}</span>
                <span className={css.grow}><strong>{q.title}</strong><span>{q.name} · {q.priority} priority · {q.files.length} files</span></span>
                <span className={hub.chip} data-tone={q.tone}>{q.st === "queued" && q.wait.length ? "Queued · waiting" : q.state}</span>
              </button>
            </div>
          ))}
        </div>
        <p className={`${css.mu} ${css.listNote}`}>A task with a prerequisite stays queued until that task is completed.</p>
      </div>
      <div className={css.detailPane}>
        {adding && !locked ? <AddTask r={r} tasks={tasks} close={() => setAdding(false)} /> : t && <Detail key={t.id} t={t} tasks={tasks} locked={locked} />}
      </div>
    </div>
  );
}
