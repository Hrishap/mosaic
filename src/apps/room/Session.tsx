"use client";

// Source: design/source/RoomSession.dc.html. One task: output, changes, tests and what the person can do to it.
import { useState } from "react";
import { AGENTS } from "../../features/agents/fixtures";
import { filesOf, projectsOf, type Room } from "../../features/rooms/engine";
import { useRooms, type SessionView } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "../hub/AgentTile";
import hub from "../hub/Hub.module.css";
import { Diff } from "./Diff";
import css from "./Room.module.css";
import type { TaskView } from "./view";

const GRANT = { run: "terminal commands", net: "internet access", folder: "the documentation folder" };
const testCls = (line: string) => (line.startsWith("✗") || line.startsWith("    ") ? "err" : line.startsWith("✓") ? "ok" : "dim");

export function Session({ r, t, view, file }: { r: Room; t: TaskView; view: SessionView; file?: string }) {
  const s = useRooms();
  const [draft, setDraft] = useState("");
  const files = filesOf(projectsOf(s.projects), r);
  const locked = r.phase === "merged" || r.phase === "closed";
  const open = ["working", "waiting", "queued", "paused"].includes(t.st) && !locked;
  const cur = t.files.find((f) => f.path === file) ?? t.files[0];
  const act = (label: string, name: "pause" | "resume" | "stopTask" | "retry", primary = false) =>
    <Button key={label} size={32} variant={primary ? "primary" : "default"} onClick={() => s.act(name, t.id)}>{label}</Button>;
  const got = r.shared.filter((n) => n.got.includes(t.id)).map((n) => n.text);
  const facts = [["Step", `${t.i} of ${t.steps} · ${t.duration}`], ["Branch (simulated)", t.branch], ["Working copy", t.dir], ["Expected output", t.expect || "Not stated"],
    ["Allowed for this agent in this room", Object.keys(t.grants).map((k) => GRANT[k as keyof typeof GRANT]).join(", ") || "Nothing beyond the defaults"], ["Shared instructions received", got.join(" · ") || "None"]];
  return (
    <div className={css.session}>
      <div className={css.sessionHead}>
        <button type="button" className={css.back} onClick={s.closeSession}>← Room</button>
        <AgentTile id={t.agent} size={40} />
        <div className={css.grow}><h2 className={css.strong}>{t.name} <span className={css.mu}>by {AGENTS[t.agent].by}</span></h2><p className={css.cut}>{t.title}</p></div>
        <span role="status" className={hub.chip} data-tone={t.tone}>{t.state}</span>
      </div>
      <div role="group" aria-label="Session views" className={css.sessionTabs}>
        {([["output", "Output"], ["changes", `Changes (${t.files.length})`], ["tests", "Tests"]] as const).map(([k, label]) => <button key={k} type="button" className={css.seg} aria-pressed={view === k} onClick={() => s.openSession(t.id, k)}>{label}</button>)}
      </div>
      <div className={css.sessionBody}>
        <div className={css.sessionMain}>
          {view === "output" && (
            <>
              <div tabIndex={0} role="log" aria-label="Session output" className={css.log} data-reverse data-theme="dark" data-code>
                <div>{(t.log.length ? t.log : [[t.wait.length ? "Queued until its prerequisite is completed." : "Not started yet.", "dim"]]).map(([text, cls], i) => <p key={i} data-cls={cls}>{text || " "}</p>)}</div>
              </div>
              <form className={css.send} onSubmit={(e) => { e.preventDefault(); if (draft.trim() && s.act("message", t.id, draft)) setDraft(""); }}>
                <input type="text" aria-label="Message to the agent" value={draft} maxLength={160} disabled={!open} placeholder={open ? "A visible message to this agent only" : "This task has ended"} onChange={(e) => setDraft(e.target.value)} />
                <Button size={32} type="submit" disabled={!open}>Send</Button>
              </form>
            </>
          )}
          {view === "changes" && (!cur ? <p className={css.mu}>This agent has not changed a file yet.</p> : (
            <>
              <div className={css.row}>{t.files.map((f) => <button key={f.path} type="button" className={css.seg} aria-pressed={f.path === cur.path} onClick={() => s.openSession(t.id, "changes", f.path)}><strong>{f.st}</strong> {f.path}</button>)}</div>
              <Diff from={cur.st === "A" ? null : files.find((x) => x.path === cur.path)?.base} to={cur.after} left={r.branch} right={t.branch} label={cur.path} />
              {!!cur.overlap.length && <p className={css.alert}>{cur.path} was also changed by {cur.overlap.join(", ")}. <button type="button" className={css.compare} onClick={() => s.setTab("review")}>Compare in Review</button></p>}
            </>
          ))}
          {view === "tests" && (!t.tests ? <p className={css.mu}>{t.denied.includes("run npm test") ? "Tests were not run: you denied the command." : "This agent has not reported a test result."}</p> : (
            <>
              <p className={css.numbers}><span><strong data-cls="ok">{t.tests.passed}</strong> passed</span><span><strong data-cls={t.tests.failed ? "err" : "dim"}>{t.tests.failed}</strong> failed</span><span><strong data-cls="dim">{t.tests.skipped}</strong> skipped</span></p>
              <p className={css.mu}>Source: {t.tests.by} · sample result</p>
              <div tabIndex={0} role="region" aria-label="Test output" className={css.log} data-theme="dark" data-code><div>{t.tests.out.map((line, i) => <p key={i} data-cls={testCls(line)}>{line}</p>)}</div></div>
            </>
          ))}
        </div>
        <aside aria-label="Task details" className={css.sessionSide}>
          {t.need && (
            <div className={css.ask}>
              <p><strong>Waiting for your approval</strong></p>
              <p className={css.mono}>{t.need.target}</p>
              <Button size={32} variant="amber" onClick={() => s.ask(r.id, t.id)}>Review request</Button>
            </div>
          )}
          {(s.err || t.error) && <p role="alert" className={css.failed}>{s.err || t.error}</p>}
          <div className={css.row}>
            {["working", "waiting", "queued"].includes(t.st) && [act("Pause", "pause"), act("Stop task", "stopTask")]}
            {t.st === "paused" && [act("Resume", "resume", true), act("Stop task", "stopTask")]}
            {["failed", "stopped", "done"].includes(t.st) && !locked && act("Retry task", "retry", t.st === "failed")}
          </div>
          {(t.st === "working" || t.st === "waiting") && <button type="button" className={css.demo} onClick={() => s.act("failTask", t.id)}>Simulate an agent failure (demo)</button>}
          <dl className={css.facts4}>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </aside>
      </div>
    </div>
  );
}
