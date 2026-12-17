"use client";

// Source: design/source/RoomTracks.dc.html. Project context, one lane per task, activity and the shared instruction.
import { useState } from "react";
import { AGENTS } from "../../features/agents/fixtures";
import { filesOf, projectsOf, type Room } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "../hub/AgentTile";
import hub from "../hub/Hub.module.css";
import { agentVar } from "./Overview";
import css from "./Room.module.css";
import { count, type TaskView } from "./view";

function peek(t: TaskView): [text: string, cls: string][] {
  if (t.need) return [["permission requested", "warn"], [t.need.target, "ask"], [t.need.reason, "dim"], ["the agent is waiting", "dim"]];
  if (t.st === "failed") return [["process ended", "err"], [t.error, "err"], ["changes made before the failure are kept", "dim"]];
  const last = t.files.filter((f) => f.after).at(-1);
  if (last && (t.st === "working" || t.st === "done")) return [[`${last.path}  +${last.add} −${last.del}`, "task"], ...last.after!.filter((x) => x.trim()).slice(-3).map((x): [string, string] => ["+ " + x, "ok"])];
  if (t.log.length) return t.log.slice(-4);
  return [["no output yet", "dim"], [t.wait.length ? "starts when its prerequisite is completed" : "waiting to start", "dim"]];
}

function Lane({ r, t }: { r: Room; t: TaskView }) {
  const s = useRooms();
  const started = t.st !== "queued";
  const stages = [{ name: "Queued", from: 0, to: 0 }, ...t.stages, { name: "Completed", from: -1, to: -1 }];
  const state = t.st === "working" || t.st === "queued" ? t.stage : t.state;
  return (
    <section aria-label={`${t.name} lane: ${t.title}, ${t.state}`} className={css.lane} data-waiting={t.st === "waiting" || undefined} style={agentVar(t.colour)}>
      <div className={css.line}>
        <AgentTile id={t.agent} size={30} />
        <div className={css.grow}>
          <p className={css.cut}><strong className={css.strong}>{t.name}</strong> <span className={css.mu}>· {t.title}</span></p>
          <p className={`${css.mono} ${css.mu} ${css.cut}`}>{t.branch} · {t.duration} · {count(t.files.length, "file")} changed</p>
        </div>
        <span role="status" className={hub.chip} data-tone={t.tone}>{state}</span>
        <Button size={32} aria-label={`View session of ${t.name}, task ${t.n}`} onClick={() => s.openSession(t.id)}>View session</Button>
      </div>
      <div role="list" aria-label={`${t.name} progress: ${t.stage}, step ${t.i} of ${t.steps}`} className={css.track}>
        {stages.map((g) => {
          const isQueued = g.from === 0 && g.to === 0, isDone = g.from === -1;
          const active = isQueued ? t.st === "queued" : isDone ? t.st === "done" : started && t.st !== "done" && t.i >= g.from && t.i < g.to;
          const why = !active ? "" : t.st === "waiting" ? " · approval" : ["failed", "paused", "stopped"].includes(t.st) ? ` · ${t.st}` : "";
          const cells = isQueued ? [started ? "done" : "next"] : isDone ? [t.st === "done" ? "complete" : "next"]
            : Array.from({ length: g.to - g.from }, (_, k) => { const i = g.from + k; return i < t.i ? "done" : i === t.i && started && t.st !== "done" ? t.st : "next"; });
          return (
            <div key={g.name} role="listitem" data-active={active ? t.st : undefined} style={{ flex: isQueued ? "0 0 62px" : isDone ? "0 0 76px" : `${Math.max(1, g.to - g.from)} 1 0` }}>
              <span aria-hidden="true" className={css.cells}>{cells.map((c, i) => <span key={i} data-s={c} />)}</span>
              <span className={css.cut}>{g.name}{why}</span>
            </div>
          );
        })}
      </div>
      <div className={css.latest}>
        <div className={css.latestText}>
          <p className={css.mu}>Latest</p>
          <p><strong>{t.st === "queued" ? t.stage : t.op}</strong></p>
          {t.st === "waiting" && <Button size={32} variant="amber" aria-label={`Review request from ${t.name}`} onClick={() => s.ask(r.id, t.id)}>Review request</Button>}
          {t.st === "failed" && <Button size={32} aria-label={`Retry ${t.name}`} onClick={() => s.act("retry", t.id)}>Retry task</Button>}
        </div>
        <div role="group" aria-label={`${t.name} latest output`} className={css.peek} data-theme="dark">
          {peek(t).map(([text, cls], i) => <p key={i} data-cls={cls}>{text || " "}</p>)}
        </div>
      </div>
    </section>
  );
}

export function Tracks({ r, tasks }: { r: Room; tasks: TaskView[] }) {
  const s = useRooms();
  const [note, setNote] = useState("");
  const projects = projectsOf(s.projects), project = projects[r.project];
  const files = filesOf(projects, r);
  const paths = [...new Set([...project.tree, ...files.map((f) => f.path)])].sort();
  const locked = r.phase === "merged" || r.phase === "closed";
  const context = [...r.context, ...(r.desc ? [r.desc] : [])];
  return (
    <div className={css.tracksWrap}>
      <div className={css.tracks}>
        <aside aria-label="Shared project context" className={css.context} tabIndex={0}>
          <h2>Agents</h2>
          {tasks.map((t) => (
            <button key={t.id} type="button" className={css.who} aria-label={`${t.name}, ${t.state}. Open session ${t.n}`} onClick={() => s.openSession(t.id)}>
              <AgentTile id={t.agent} size={26} /><span><strong>{t.name}</strong><span className={css.mu}>{t.state}</span></span>
            </button>
          ))}
          <h2>Base project</h2>
          <div className={css.base}><p className={css.mono}><strong>{r.branch} @ {project.head}</strong></p><p className={css.mu}>{r.phase === "merged" ? "Accepted files merged (simulated). Snapshot kept." : "Unchanged. Agents work in copies."}</p></div>
          <h2>Shared context</h2>
          <ul>{(context.length ? context : ["Room objective only"]).map((c) => <li key={c}>{c}</li>)}</ul>
          <p className={css.mu}>{r.objective}</p>
          <h2>{project.name} files</h2>
          {paths.map((path) => {
            const f = files.find((x) => x.path === path);
            const who = f?.props.map((p) => AGENTS[p.agent].name).join(" and ");
            return (
              <button key={path} type="button" className={css.file} disabled={!f} data-conflict={f?.conflict || undefined} aria-label={path + (f ? `, changed by ${who}${f.conflict ? ", conflict" : ""}` : ", unchanged")} onClick={() => s.setTab("review")}>
                <span className={css.cut}>{path}</span>
                {f?.conflict && <span aria-hidden="true">!</span>}
                {f?.props.map((p) => <span key={p.tid} aria-hidden="true" className={css.mark} style={agentVar(`var(${AGENTS[p.agent].tone})`)} />)}
              </button>
            );
          })}
          <p className={css.mu}>Squares show whose working copy changed a file. The base files are unchanged.</p>
        </aside>
        <div className={css.lanes}>
          {!tasks.length && (
            <div className={css.empty}>
              <p className={css.h1}>This room has no tasks yet</p>
              <p className={css.mu}>Add a task and give it to an agent. It gets its own working copy from {r.branch}.</p>
              <Button variant="primary" onClick={() => s.setTab("tasks")}>Add a task</Button>
            </div>
          )}
          {tasks.map((t) => <Lane key={t.id} r={r} t={t} />)}
        </div>
        <aside aria-label="Room activity" className={css.activity}>
          <h2>Activity</h2>
          <div role="log" tabIndex={0} aria-label="Activity" className={css.events}>
            {r.events.map((e) => {
              const t = tasks.find((q) => q.id === e.tid);
              return (
                <div key={e.n} data-tone={e.tone || undefined} style={agentVar(t?.colour ?? "var(--mu)")}>
                  <span aria-hidden="true" className={css.mark} />
                  <div><p className={css.mu}><span className={css.mono}>{e.at}</span> · {t?.name ?? "Room"}</p><p>{e.text}</p></div>
                </div>
              );
            })}
          </div>
          <div className={css.shared}>
            <h2>Shared instruction to every agent</h2>
            {r.shared.map((n) => (
              <div key={n.id} className={css.note}>
                <p>“{n.text}”</p>
                <p className={css.mu}>{tasks.map((t) => t.name + (n.got.includes(t.id) ? " ✓ received" : ["done", "stopped", "failed"].includes(t.st) ? ` · not received (${t.state.toLowerCase()})` : " · pending")).join(" · ") || "No agents yet"}</p>
              </div>
            ))}
            <form className={css.send} onSubmit={(e) => { e.preventDefault(); if (note.trim() && s.act("shareNote", note)) setNote(""); }}>
              <input type="text" aria-label="Shared instruction" value={note} maxLength={140} disabled={locked} placeholder="Visible to all agents" onChange={(e) => setNote(e.target.value)} />
              <Button size={32} type="submit" disabled={locked}>Share</Button>
            </form>
            <p className={css.mu}>Agents do not talk to each other here. They receive only what you see.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
