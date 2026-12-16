"use client";

// Source: design/source/AgentTerm.dc.html. A drawing of a session, not the provider's interface: the rules live in features/agents.
import { useEffect, useRef, useState } from "react";
import { agentName } from "../../features/agents/engine";
import { AGENTS, PHASE } from "../../features/agents/fixtures";
import { PROJECTS, SCRIPTS } from "../../features/agents/scripts";
import { canAllow, isLive, isOpen, type Session } from "../../features/agents/sessions";
import { arranged, useAgents } from "../../features/agents/store";
import { useWindowSpace } from "../../shell/Window";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { useHeldFocus } from "../../ui/useHeldFocus";
import { AgentTile } from "../hub/AgentTile";
import css from "./App.module.css";

export default function AgentApp() {
  const sessions = useAgents((s) => s.sessions);
  const focus = useAgents((s) => s.focus);
  const q = sessions.find((x) => x.id === focus);
  const tabs = sessions.filter((x) => isOpen(x) || x.id === focus);
  // With the arrangement off in Agent Hub, the person can still ask for it here, until it is in place.
  const off = useAgents((s) => !s.opts.layout);
  const space = useWindowSpace();
  const placed = useShell((s) => arranged(s.sets[space]));
  const offer = !!q && off && !placed;

  const root = useRef<HTMLDivElement>(null);
  const onFocus = useHeldFocus(root);
  // The window that opened this one may be gone with the focus: take it over.
  useEffect(() => {
    if (document.activeElement === document.body) root.current!.focus({ preventScroll: true });
  }, []);

  // The terminal stays dark in both themes (docs/02): its subtree takes the dark tokens.
  return (
    <div ref={root} className={css.root} data-theme="dark" data-agent-body="" tabIndex={-1} onFocus={onFocus}>
      <div className={css.tabs} role="group" aria-label="Open agent sessions">
        {tabs.map((x) => <Tab key={x.id} q={x} on={x.id === focus} />)}
        {offer && <button type="button" className={`${css.more} ${css.push}`} onClick={() => useAgents.getState().arrange(q.id)}>Open beside editor</button>}
        <button type="button" className={`${css.more} ${offer ? "" : css.push}`} onClick={() => useAgents.getState().newSession()}>+ New session</button>
      </div>
      <p className={css.label}>Sample session drawn by MOSAIC. Not the provider’s interface.</p>
      {q ? <View q={q} /> : <Empty sessions={sessions} />}
    </div>
  );
}

function Tab({ q, on }: { q: Session; on: boolean }) {
  const name = useAgents((s) => agentName(s, q.agent));
  const [word, tone] = PHASE[q.phase];
  return (
    <button type="button" className={css.tab} aria-pressed={on} style={on ? { boxShadow: `inset 0 3px 0 var(${AGENTS[q.agent].tone})` } : undefined} onClick={() => useAgents.getState().focusSession(q.id)}>
      <AgentTile id={q.agent} size={26} />
      <span className={css.grow}>
        <span className={css.cut}>{name}</span>
        <span className={css.word} style={{ color: `var(${tone})` }}>{word}</span>
      </span>
    </button>
  );
}

function Empty({ sessions }: { sessions: Session[] }) {
  return (
    <div className={css.empty}>
      <h2>No session selected</h2>
      <p>{sessions.length ? "Open a recent session." : "Nothing yet. Start a session in Agent Hub and it appears here."}</p>
      <ul>
        {sessions.map((x) => (
          <li key={x.id}>
            <button type="button" className={css.row} onClick={() => useAgents.getState().focusSession(x.id)}>
              <AgentTile id={x.agent} size={30} />
              <span className={css.grow}>
                <span className={css.cut}>{x.name}</span>
                <span className={css.word}>{PROJECTS[x.project].name} · <span className={css.mono}>{x.last}</span> · {PHASE[x.phase][0]}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function View({ q }: { q: Session }) {
  const s = useAgents();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = drafts[q.id] ?? "";
  const a = AGENTS[q.agent], name = agentName(s, q.agent), P = PROJECTS[q.project];
  const [word, tone] = PHASE[q.phase];
  const steps = SCRIPTS[q.project].length, at = q.phase === "done" ? steps : q.i, live = isLive(q);

  return (
    <>
      <div className={css.head} style={{ boxShadow: `inset 6px 0 0 var(${a.tone})` }}>
        <AgentTile id={q.agent} size={46} />
        <div className={css.grow}>
          <p className={css.cut}><span className={css.agent}>{name}</span> <span className={css.mu}>by {a.by}</span></p>
          <p className={css.cut}><strong>{q.name}</strong></p>
          <p className={`${css.cut} ${css.path}`}>{q.dir} · {P.branch}</p>
        </div>
        <span role="status" className={css.chip} style={{ background: `var(${tone})` }}>{word}</span>
      </div>
      <div className={css.progress}>
        <div className={css.segs} aria-hidden="true">
          {Array.from({ length: steps }, (_, i) => <span key={i} style={{ background: i < at ? `var(${a.tone})` : i === at && live ? `var(${tone})` : "var(--win3)" }} />)}
        </div>
        <p><span className={css.cut}>{q.op}</span><span className={`${css.mu} ${css.mono}`}>Step {Math.min(steps, at + (live ? 1 : 0))} of {steps} · {q.mins < 1 ? "under 1 min" : `${q.mins} min`}</span></p>
      </div>
      <div className={css.scroll} tabIndex={0} role="group" aria-label="Session scrollback">
        <div className={css.inner} role="log" aria-label="Session output" style={{ fontSize: s.opts.text }}>
          {q.log.map(([text, cls], i) => <div key={i} className={css.line} data-cls={cls || undefined} style={cls === "task" ? { color: `var(${a.tone})` } : undefined}>{text || " "}</div>)}
        </div>
      </div>
      {q.phase === "waiting" && (
        <div role="status" className={css.ask}>
          <span aria-hidden="true" className={css.hazard} />
          <div className={css.grow}>
            <strong>Paused for your approval</strong>
            <p className={`${css.cut} ${css.path}`}>{SCRIPTS[q.project][q.i].need!.cmd}</p>
          </div>
          <Button size={32} variant="amber" onClick={() => s.review(q.id)}>Review request</Button>
        </div>
      )}
      {q.phase === "blocked" && <Blocked q={q} name={name} />}
      {!live && (
        <div role="status" className={css.ended}>
          <strong className={css.grow}>{q.phase === "done" ? <>Session completed · <span className={css.mono}>{q.changes.length}</span> files changed</> : "Session stopped · changes so far are kept"}</strong>
          <Button size={32} variant="primary" onClick={() => s.openSession(q.id, false, "session")}>View summary</Button>
          <Button size={32} onClick={() => s.openSession(q.id, false, "git")}>View changes</Button>
          <Button size={32} onClick={() => { s.newSession(q.agent, q.project); useAgents.getState().setForm({ task: q.task, name: q.name }); }}>Start again</Button>
        </div>
      )}
      <form className={css.input} onSubmit={(e) => { e.preventDefault(); s.instruct(q.id, draft); setDrafts({ ...drafts, [q.id]: "" }); }}>
        <span aria-hidden="true" style={{ color: `var(${a.tone})` }}>❯</span>
        {/* Typing must never reach window or shell shortcuts. */}
        <input aria-label="Instruction for the agent" value={draft} disabled={!live} autoComplete="off" spellCheck={false} placeholder={live ? "Add an instruction, then press Enter" : "This session has ended"} onChange={(e) => setDrafts({ ...drafts, [q.id]: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
        <Button size={32} disabled={!live} onClick={() => s.stopSession(q.id)}>Stop session</Button>
      </form>
    </>
  );
}

function Blocked({ q, name }: { q: Session; name: string }) {
  const s = useAgents();
  const by = AGENTS[q.agent].by, ready = s.st[q.agent] === "ready";
  const resumable = (q.block === "auth" && ready) || (q.block === "share" && ready && s.share[q.agent]);
  const text =
    q.block === "auth" ? (ready ? `${name} is connected again.` : `${name} needs you to sign in with ${by} before this session can continue.`)
      : q.block === "share" ? (s.share[q.agent] ? `Sending to ${by} is on again.` : `Sending to ${by} is off. Turn it on in Agent Hub.`)
        : q.block === "edit" ? "This session may read but not edit. Choose how to go on."
          : "Without read access the agent cannot start.";
  const allow = canAllow(s, q);
  return (
    <div role="status" className={css.blocked}>
      <strong>Blocked · {q.op}</strong>
      <p>{text}</p>
      <div className={css.actions}>
        {allow && <Button size={32} variant="amber" onClick={() => s.unblockSession(q.id, "allow")}>Allow {q.block === "read" ? "reading" : "editing"} for this session</Button>}
        {q.block === "edit" && <Button size={32} onClick={() => s.unblockSession(q.id, "ro")}>Continue read-only (written plan)</Button>}
        {resumable ? <Button size={32} variant="primary" onClick={() => s.unblockSession(q.id, "continue")}>Continue session</Button>
          : !allow && <Button size={32} onClick={() => s.openHub("detail", q.agent)}>Open Agent Hub</Button>}
      </div>
    </div>
  );
}
