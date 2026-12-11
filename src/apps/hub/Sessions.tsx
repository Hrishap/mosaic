"use client";

// Source: design/source/HubSessions.dc.html. Every session here is simulated.
import { agentName } from "../../features/agents/engine";
import { AGENTS, PHASE } from "../../features/agents/fixtures";
import { PROJECTS, SCRIPTS } from "../../features/agents/scripts";
import { isLive, type Session } from "../../features/agents/sessions";
import { useAgents, type AgentState } from "../../features/agents/store";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { Tab, TabList } from "../../ui/Tab";
import { AgentTile } from "./AgentTile";
import css from "./Hub.module.css";

const FILTERS: [AgentState["filter"], name: string, emptyTitle: string, emptyText: string][] = [
  ["all", "All", "No sessions", "Start a session and it appears here with its status."],
  ["working", "Running", "No running sessions", "Nothing is working right now. Start a session, or reopen a finished one."],
  ["waiting", "Waiting for approval", "No pending approvals", "When an agent needs permission, it pauses and shows up here."],
  ["done", "Completed", "Nothing completed yet", "Finished sessions keep their summary and changes."],
  ["stopped", "Stopped", "No stopped sessions", "Sessions you stop are listed here."],
  ["blocked", "Blocked", "Nothing is blocked", "A session is blocked when a permission or sign-in is missing."],
];
const UNDONE = "sessions-undone";
const later = () => useShell.getState().say("Not built yet (Phase 5c)", "The agent workspace arrives in the next part. This prototype is simulated.", "neutral");
const duration = (q: Session) => (q.mins < 1 ? "under 1 min" : `${q.mins} min`);

export function Sessions() {
  const s = useAgents();
  const list = s.sessions.filter((q) => s.filter === "all" || q.phase === s.filter);
  const sel = list.find((q) => q.id === s.picked) ?? list[0];
  const [, , emptyTitle, emptyText] = FILTERS.find(([id]) => id === s.filter)!;

  return (
    <div className={css.launch}>
      <div className={css.sessions}>
        <div className={css.head}>
          <h1 className={`${css.h1small} ${css.grow}`}>Sessions</h1>
          <Button size={32} aria-describedby={UNDONE} onClick={s.clearFinished}>Remove finished</Button>
          <Button variant="primary" onClick={() => s.newSession()}>New session</Button>
        </div>
        <p id={UNDONE} className={css.note}>Removing a session cannot be undone.</p>
        <TabList label="Filter sessions" className={css.sessionTabs}>
          {FILTERS.map(([id, name]) => (
            <Tab key={id} id={`sessions-${id}`} controls="sessions-list" className={css.filter} active={id === s.filter} onSelect={() => s.setFilter(id)}
              label={<>{name} <span className={css.count}>{id === "all" ? s.sessions.length : s.sessions.filter((q) => q.phase === id).length}</span></>} />
          ))}
        </TabList>
        <div id="sessions-list" role="tabpanel" aria-labelledby={`sessions-${s.filter}`} className={css.sessionList}>
          {!list.length && (
            <div className={css.none}>
              <h2>{emptyTitle}</h2>
              <p className={css.mu}>{emptyText}</p>
              <Button size={32} onClick={() => s.newSession()}>Start a session</Button>
            </div>
          )}
          {list.map((q) => <Row key={q.id} q={q} on={q === sel} />)}
        </div>
      </div>
      <aside className={css.able} aria-label="Session details">
        {/* Keyed: focused buttons must not carry over to another session, or a second Enter acts on it. */}
        {sel ? <Details key={sel.id} q={sel} /> : <p className={css.mu}>Choose a session to see its details.</p>}
      </aside>
    </div>
  );
}

function Row({ q, on }: { q: Session; on: boolean }) {
  const s = useAgents();
  const [word, tone] = PHASE[q.phase];
  const bar = on ? AGENTS[q.agent].tone : q.phase === "waiting" ? "--amb" : null;
  return (
    <div data-session={q.name} className={css.sessionRow} data-on={on || undefined} style={bar ? { boxShadow: `inset 5px 0 0 var(${bar})` } : undefined}>
      <button type="button" className={css.sessionPick} aria-pressed={on} onClick={() => s.pick(q.id)}>
        <AgentTile id={q.agent} size={30} />
        <span className={css.grow}>
          <span className={css.sessionName}>{q.name}</span>
          <span className={css.line1}>{agentName(s, q.agent)} · {PROJECTS[q.project].name} · {q.task}</span>
          <span className={css.line1}>Last activity <span className={css.mono}>{q.last}</span> · {q.activity[0]?.[1] ?? q.op}</span>
        </span>
        <span className={css.sessionSide}>
          <span className={css.sessionState} style={{ color: `var(${tone})` }}>{word}</span>
          <span className={css.sessionMeta}>{duration(q)}</span>
        </span>
      </button>
      <Button size={32} aria-label={`Open ${q.name}`} onClick={() => s.openSession(q.id)}>Open</Button>
    </div>
  );
}

function Details({ q }: { q: Session }) {
  const s = useAgents();
  const [word, tone] = PHASE[q.phase];
  const need = q.phase === "waiting" ? SCRIPTS[q.project][q.i].need : undefined;
  const facts: [string, string][] = [["Agent", `${agentName(s, q.agent)} by ${AGENTS[q.agent].by}`], ["Project", PROJECTS[q.project].name], ["Folder", q.dir], ["Started", q.started], ["Duration", duration(q)], ["Changes", `${q.changes.length} ${q.changes.length === 1 ? "file" : "files"}`]];
  return (
    <div className={css.ableBody}>
      <AgentTile id={q.agent} size={46} />
      <h2 className={css.pickedName}>{q.name}</h2>
      <p className={css.pickedState} style={{ color: `var(${tone})` }}>{word} · {need?.cmd ?? q.op}</p>
      <p className={css.pickedTask}>{q.task}</p>
      <dl className={`${css.facts} ${css.sessionFacts}`}>
        {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className={k === "Agent" || k === "Project" ? undefined : css.mono}>{v}</dd></div>)}
      </dl>
      {/* Keys keep "Stop" and "Remove" separate buttons, so a second Enter after stopping removes nothing. */}
      <div className={css.sessionActions}>
        {need && <Button key="review" variant="amber" onClick={() => s.openSession(q.id, true)}>Review request</Button>}
        <Button key="open" variant="primary" onClick={() => s.openSession(q.id)}>Open session</Button>
        <Button key="summary" onClick={later}>View summary</Button>
        <Button key="changes" onClick={later}>View changes</Button>
        {isLive(q)
          ? <Button key="stop" onClick={() => s.stopSession(q.id)}>Stop session</Button>
          : <Button key="remove" aria-describedby={UNDONE} onClick={() => s.removeSession(q.id)}>Remove from recent</Button>}
      </div>
      <h3 className={css.activity}>Activity</h3>
      <ul className={css.activityList}>
        {q.activity.slice(0, 6).map(([t, text], i) => <li key={i}><span>{t}</span>{text}</li>)}
      </ul>
    </div>
  );
}
