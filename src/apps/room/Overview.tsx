"use client";

// Source: design/source/AppRoom.dc.html (simple view) and RoomLive.dc.html (the Agent tracks tab). Everything shown is simulated.
import { useState, type CSSProperties } from "react";
import type { Room } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "../hub/AgentTile";
import hub from "../hub/Hub.module.css";
import css from "./Room.module.css";
import { count, type TaskView } from "./view";

export const agentVar = (colour: string) => ({ "--agent": colour }) as CSSProperties;

export function Simple({ r, tasks, detail }: { r: Room; tasks: TaskView[]; detail: () => void }) {
  const s = useRooms();
  const of = (...st: string[]) => tasks.filter((t) => st.includes(t.st)).length;
  const waiting = tasks.filter((t) => t.st === "waiting");
  const working = of("working", "queued"), done = of("done"), failed = of("failed");
  const parts = [working ? count(working, "agent") + " working" : "", waiting.length ? `${waiting.length} waiting for you` : "", done ? `${done} done` : "", failed ? `${failed} failed` : ""].filter(Boolean);
  return (
    <div className={css.simple}>
      <p className={css.mu}>{parts.join(" · ") || "No tasks yet"} · {r.objective || "Not planned yet."}</p>
      {waiting.map((t) => (
        <div key={t.id} role="status" className={css.needs}>
          <span aria-hidden="true" className={css.hatch} />
          <div className={css.grow}>
            <p className={css.kicker}>NEEDS YOU</p>
            <p className={css.strong}>{t.name} asks to {t.need?.title ?? "continue"}</p>
            <p className={`${css.mono} ${css.mu}`}>{t.need?.target}</p>
          </div>
          <Button size={40} variant="amber" onClick={() => s.ask(r.id, t.id)}>Review request</Button>
        </div>
      ))}
      {!waiting.length && !!tasks.length && (
        <p role="status" className={css.clear}><strong>Nothing needs you right now.</strong> <span className={css.mu}>Agents ask here before reading outside their copy, running code or going online.</span></p>
      )}
      <div className={css.cards}>
        {tasks.map((t) => {
          const found = t.stages.findIndex((x) => x.name === t.stage);
          const idx = found >= 0 ? found : Math.max(0, t.stages.findIndex((x) => t.i >= x.from && t.i < x.to));
          const step = found >= 0 ? `Step ${idx + 1} of ${t.stages.length} · ${t.stage}` : t.st === "done" ? "Completed" : `Paused in step ${idx + 1} of ${t.stages.length} (${t.stages[idx].name}) · ${t.stage}`;
          return (
            <article key={t.id} aria-label={`${t.name}: ${t.title}`} className={css.card} style={{ "--edge": `var(${t.tone})` } as CSSProperties}>
              <div className={css.line}><AgentTile id={t.agent} size={30} /><strong className={css.grow}>{t.name}</strong><span className={hub.chip} data-tone={t.tone}>{t.state}</span></div>
              <h2 className={css.strong}>{t.title}</h2>
              <div aria-hidden="true" className={css.dots}>{t.stages.map((x, i) => <span key={x.name} data-s={i < idx || t.st === "done" ? "done" : i === idx ? "now" : "next"} />)}</div>
              <p className={css.mu}>{step}</p>
              <p>{t.op}</p>
              <p className={`${css.mono} ${css.mu}`}>{t.files.length ? `${count(t.files.length, "file")} changed · +${t.add} −${t.del}` : "No files changed yet"}</p>
              <div className={css.row}>
                <Button size={32} aria-label={`Open session ${t.name}, task ${t.n}`} onClick={() => s.openSession(t.id)}>Open session</Button>
                {t.st === "waiting" && <Button size={32} variant="amber" aria-label={`Review request from ${t.name}`} onClick={() => s.ask(r.id, t.id)}>Review request</Button>}
              </div>
            </article>
          );
        })}
      </div>
      <button type="button" className={css.link} onClick={detail}>Show tracks, activity and the shared instruction</button>
    </div>
  );
}

function Band({ r, t }: { r: Room; t: TaskView }) {
  const s = useRooms();
  const [chosen, setView] = useState<"code" | "out">();
  const [draft, setDraft] = useState("");
  const view = chosen ?? (t.files.length ? "code" : "out");
  const open = ["working", "waiting", "queued", "paused"].includes(t.st) && r.phase !== "merged" && r.phase !== "closed";
  const send = () => { if (draft.trim() && s.act("message", t.id, draft)) setDraft(""); };
  const action = (label: string, run: () => void) => <Button key={label} size={32} aria-label={`${label} ${t.name}, task ${t.n}`} onClick={run}>{label}</Button>;
  return (
    <section aria-label={`${t.name} track: ${t.title}`} className={css.band} style={agentVar(t.colour)}>
      <div className={css.plan}>
        <div className={css.line}><AgentTile id={t.agent} size={30} /><div><p className={css.strong}>{t.name}</p><span role="status" className={hub.chip} data-tone={t.tone}>{t.state}</span></div></div>
        <p><strong>{t.title}</strong></p>
        <ol>
          {t.stages.map((x) => {
            const state = t.st === "done" || t.i >= x.to ? "done" : t.i >= x.from && t.st !== "queued" ? "now" : "next";
            return <li key={x.name} data-s={state} aria-current={state === "now" ? "step" : undefined}><span aria-hidden="true">{state === "done" ? "✓" : state === "now" ? "▸" : "·"}</span>{x.name}</li>;
          })}
        </ol>
      </div>
      <div className={css.output} data-theme="dark">
        <div role="group" aria-label={`${t.name} view`} className={css.views}>
          {([["code", `Code (${t.files.length})`], ["out", "Output"]] as const).map(([k, label]) => <button key={k} type="button" aria-pressed={view === k} aria-label={`${t.name} ${label}`} onClick={() => setView(k)}>{label}</button>)}
        </div>
        <div tabIndex={0} role="region" aria-label={`${t.name} ${view === "code" ? "code" : "output"}, task ${t.n}`} className={css.log} data-reverse={view === "out" || undefined}>
          <div>
            {view === "out" && (t.log.length ? t.log.map(([text, cls], i) => <p key={i} data-cls={cls}>{text || " "}</p>) : <p data-cls="dim">{t.wait.length ? "Queued until its prerequisite is completed." : "Not started."}</p>)}
            {view === "code" && !t.files.length && <p data-cls="dim">No file changed yet.</p>}
            {view === "code" && [...t.files].reverse().map((f) => (
              <div key={f.path}>
                <p data-head>{{ A: "added", M: "modified", D: "deleted" }[f.st]}  {f.path}   +{f.add} −{f.del}</p>
                {f.after ? f.after.map((x, i) => <p key={i}>{String(i + 1).padStart(2, " ")}  {x}</p>) : <p data-cls="err">    file removed in this working copy</p>}
                <p> </p>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className={css.side}>
        <div className={css.facts2}>
          <p className={css.mu}>Working copy</p>
          <p className={css.mono}><strong>{t.branch}</strong></p>
          <p>{t.op} · {t.duration}{t.wait.length ? " · waiting on a prerequisite" : ""}</p>
          {r.shared.filter((n) => n.got.includes(t.id)).map((n) => <p key={n.id} className={css.note}>Received: “{n.text}”</p>)}
        </div>
        {t.st === "waiting" && <Button size={32} variant="amber" aria-label={`Review request from ${t.name}`} onClick={() => s.ask(r.id, t.id)}>Review request</Button>}
        <div className={css.row}>
          {action("Open session", () => s.openSession(t.id))}
          {["working", "waiting", "queued"].includes(t.st) && action("Pause", () => s.act("pause", t.id))}
          {t.st === "paused" && action("Resume", () => s.act("resume", t.id))}
          {["working", "waiting", "queued", "paused"].includes(t.st) && action("Stop", () => s.act("stopTask", t.id))}
          {["failed", "stopped", "done"].includes(t.st) && r.phase !== "merged" && r.phase !== "closed" && action("Retry", () => s.act("retry", t.id))}
        </div>
        <form className={css.send} onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input type="text" aria-label={`Message ${t.name} task ${t.n}`} value={draft} maxLength={160} disabled={!open} placeholder={open ? `Message ${t.name}` : "Task has ended"} onChange={(e) => setDraft(e.target.value)} />
          <Button size={32} type="submit" disabled={!open} aria-label={`Send to ${t.name}, task ${t.n}`}>Send</Button>
        </form>
      </div>
    </section>
  );
}

export function Detailed({ r, tasks }: { r: Room; tasks: TaskView[] }) {
  return tasks.length ? <>{tasks.map((t) => <Band key={t.id} r={r} t={t} />)}</> : <p className={css.empty}>No tasks yet. Add one in the Tasks view.</p>;
}
