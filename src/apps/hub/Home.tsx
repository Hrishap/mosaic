"use client";

// Source: design/source/HubHome.dc.html. Every connection and session shown here is sample data.
import { AGENT_IDS, agentName, type AgentId, type Status } from "../../features/agents/engine";
import { AGENTS, PHASE } from "../../features/agents/fixtures";
import { useAgents } from "../../features/agents/store";
import { useModes } from "../../features/modes/store";
import { Button } from "../../ui/Button";
import { PROJECTS, SCRIPTS } from "../../features/agents/scripts";
import { isOpen } from "../../features/agents/sessions";
import { AgentTile } from "./AgentTile";
import css from "./Hub.module.css";

export const CONNECTION: Record<Status, string> = { ready: "Connected", signedout: "Not authenticated", signingin: "Connecting", failed: "Connection failed", missing: "Not connected", installing: "Not connected" };
export const INSTALL = (st: Status) => (st === "missing" ? "Not installed" : st === "installing" ? "Installing" : "Installed");
export const toneOf = (st: Status) => (st === "ready" ? "mint" : st === "missing" || st === "installing" ? "mu" : "amb");

const GROUPS = [["Connected", "mint"], ["Installed, needs sign-in", "amb"], ["Available", "mu"]] as const;

function Row({ id }: { id: AgentId }) {
  const s = useAgents();
  const st = s.st[id], a = AGENTS[id], name = agentName(s, id);
  const isDef = s.def === id, lead = isDef && st === "ready", tone = toneOf(st);
  const used = s.used[id];
  const active = s.sessions.filter((q) => q.agent === id && isOpen(q)).length;
  const preferred = useModes((m) => m.list.filter((x) => x.agent === id).map((x) => x.name).join(", "));
  const btn = (label: string, onClick: () => void, variant?: "primary" | "amber") => (
    <Button size={lead && variant ? 40 : 32} variant={variant} aria-label={`${label} ${name}`} onClick={onClick}>{label}</Button>
  );
  const detail = () => s.show("detail", id);
  return (
    <li data-agent={name} className={`${css.agent} ${lead ? css.lead : tone === "amb" ? css.needs : tone === "mu" ? css.gone : css.plain}`} style={lead ? { boxShadow: `inset 7px 0 0 var(${a.tone})` } : undefined}>
      <AgentTile id={id} size={lead ? 60 : 40} />
      <div className={css.grow}>
        <div className={css.nameRow}>
          <span className={lead ? css.leadName : css.name}>{name}</span>
          <span className={css.by}>by {a.by}</span>
          {isDef && <span className={css.def}>Default</span>}
        </div>
        <p className={css.text}>{a.text}</p>
        <p className={css.meta}>
          <span className={css.conn} data-tone={tone}>{CONNECTION[st]}</span>
          <span> · {INSTALL(st)} · {used ? `last used ${used}` : "never used"} · {active} active {active === 1 ? "session" : "sessions"}</span>
        </p>
        {preferred && <p className={`${css.meta} ${css.mint}`}>Preferred in {preferred}</p>}
        <div className={css.actions}>
          {st === "ready" ? <>{btn("Launch", () => s.newSession(id), lead ? "primary" : undefined)}{btn("Configure", detail)}{!isDef && btn("Set as default", () => s.makeDefault(id))}</>
            : tone === "amb" ? <>{btn(st === "failed" ? "Try again" : "Sign in", detail, "amber")}{btn("Configure", detail)}</>
            : btn("Set up", detail)}
        </div>
      </div>
    </li>
  );
}

export function Home() {
  const s = useAgents();
  const mode = useModes((m) => m.list.find((x) => x.id === m.active)?.name);
  const ids = [...AGENT_IDS].sort((a, b) => Number(b === s.def) - Number(a === s.def));
  const wait = s.sessions.find((q) => q.phase === "waiting");
  const all = () => {
    s.setFilter("all");
    if (s.focus) s.pick(s.focus);
    s.show("sessions");
  };
  return (
    <div className={css.page}>
      <div className={css.head}>
        <div className={css.grow}>
          <h1 className={css.h1}>Agent Hub</h1>
          <p className={css.sub}>Use any agent. Work in one environment. Stay in control.</p>
        </div>
        <Button onClick={() => s.show("prefs")}>Agent preferences</Button>
        <Button onClick={() => s.show("add")}>Add agent</Button>
        <Button variant="primary" onClick={() => s.newSession()}>New session</Button>
      </div>
      <div className={css.stats}>
        <p className={css.stat}><span className={`${css.num} ${css.mint}`}>{AGENT_IDS.filter((id) => s.st[id] === "ready").length}</span><span className={css.mu}>connected<br />agents</span></p>
        <p className={css.stat}><span className={css.num}>{s.sessions.filter((q) => q.phase === "working" || q.phase === "waiting").length}</span><span className={css.mu}>running<br />sessions</span></p>
        <div className={css.defBox}>
          <p className={css.mu}>Default agent</p>
          <p className={css.defName} data-testid="default-agent">{agentName(s, s.def)}</p>
          <p className={css.defNote}>{s.st[s.def] !== "ready" ? "Not connected yet" : mode ? `${mode} mode is active` : "Used when nothing else is preferred"}</p>
        </div>
      </div>
      {wait && (
        <div className={css.waiting}>
          <p className={css.grow}><strong>{agentName(s, wait.agent)} is waiting for your approval</strong><br /><span className={css.mu}>{wait.name} · {SCRIPTS[wait.project][wait.i].need!.cmd}</span></p>
          <Button size={32} variant="amber" onClick={() => s.openSession(wait.id, true)}>Review request</Button>
        </div>
      )}
      <div className={css.cols}>
        <div className={css.grow}>
          {GROUPS.map(([title, tone]) => {
            const rows = ids.filter((id) => toneOf(s.st[id]) === tone);
            return rows.length > 0 && (
              <section key={title} aria-label={title}>
                <h2 className={css.h2}>{title}</h2>
                <ul>{rows.map((id) => <Row key={id} id={id} />)}</ul>
              </section>
            );
          })}
        </div>
        <section className={css.recent} aria-label="Recent sessions">
          <h2>Recent sessions</h2>
          {!s.sessions.length && <p className={css.mu}>Nothing yet. Start a session and it appears here.</p>}
          {s.sessions.slice(0, 5).map((q) => (
            <button key={q.id} type="button" className={css.session} onClick={() => s.openSession(q.id)}>
              <AgentTile id={q.agent} size={30} />
              <span className={css.grow}>
                <span className={css.sessionName}>{q.name}</span>
                <span className={css.sessionMeta}>{PROJECTS[q.project].name} · {q.last}</span>
                <span className={css.sessionState} style={{ color: `var(${PHASE[q.phase][1]})` }}>{PHASE[q.phase][0]}</span>
              </span>
            </button>
          ))}
          <Button className={css.all} onClick={all}>All sessions</Button>
        </section>
      </div>
    </div>
  );
}
