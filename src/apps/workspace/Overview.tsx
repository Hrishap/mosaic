"use client";

// Source: design/source/AgentOverview.dc.html.
import { agentName } from "../../features/agents/engine";
import { AGENTS, PHASE, PROFILES } from "../../features/agents/fixtures";
import { PROJECTS } from "../../features/agents/scripts";
import { useAgents } from "../../features/agents/store";
import { fileOf, focusOf, totals } from "../../features/agents/view";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import NoSession from "./NoSession";
import css from "./Workspace.module.css";

const LEVEL = { allow: "Allow", ask: "Ask", off: "Off" };

export default function Overview() {
  const q = useAgents(focusOf);
  const name = useAgents((s) => (q ? agentName(s, q.agent) : ""));
  const chosen = useAgents((s) => (s.focus ? s.file[s.focus] : undefined));
  if (!q) return <NoSession />;
  const [word, tone] = PHASE[q.phase], n = totals(q), { tested, covered } = q.flags;
  const summary = [
    `${q.changes.length} files changed (${n.added} added, ${n.modified} modified, ${n.deleted} deleted)`,
    tested === true ? "Tests were run" : tested === false ? "Tests were not run" : "No test run recorded",
    ...(covered === undefined ? [] : [covered ? "Coverage measured" : "Coverage not measured"]),
    ...(q.ro ? ["Read-only: nothing was written"] : []),
  ];
  const facts: [string, string][] = [
    ["Provider", `${name} · ${AGENTS[q.agent].by}`], ["Task", q.task], ["Project", `${PROJECTS[q.project].name} · ${q.dir}`], ["Status", word],
    ["Started", `${q.started} · ${q.mins < 1 ? "under 1 min" : `${q.mins} min`}`], ["Now", q.op], ["Profile", PROFILES[q.profile].name],
    ...(q.context.length ? [["Context", q.context.join(", ")] as [string, string]] : []),
  ];
  const perms = [
    ["Read", q.perms.read === "allow" ? "Allow" : "Deny"], ["Edit", q.perms.edit === "allow" ? "Allow" : "Deny"],
    ["Commands", q.grants.run ? "Allowed this session" : LEVEL[q.perms.run]], ["Internet", q.grants.net ? "Allowed this session" : LEVEL[q.perms.net]], ["Other sharing", "Off"],
  ];
  const open = (app: "web" | "term" | "files") => () => useShell.getState().open(app);
  const allSessions = () => {
    const a = useAgents.getState();
    a.openHub("sessions");
    a.setFilter("all"); // clears the pick, so it goes first
    a.pick(q.id);
  };

  return (
    <div className={css.root}>
      <div className={css.body} role="group" aria-label="Session details" tabIndex={0}>
        <p className={css.sub}>Simulated session</p>
        {(q.phase === "done" || q.phase === "stopped") && (
          <div className={css.summary}>
            <h3>{q.phase === "done" ? "Summary · completed" : "Summary · stopped"}</h3>
            {summary.map((t) => <p key={t}>{t}</p>)}
          </div>
        )}
        <dl className={css.facts}>
          {facts.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd style={k === "Status" ? { color: `var(${tone})`, fontWeight: 700 } : undefined}>{v}</dd></div>
          ))}
        </dl>
        <ul className={css.perms} aria-label="Permissions">
          {perms.map(([k, v]) => <li key={k} data-level={v === "Ask" ? "ask" : v === "Deny" || v === "Off" ? "off" : "on"}>{k} · {v}</li>)}
        </ul>
        <h3 className={css.rule}>Recent activity</h3>
        {q.activity.map(([t, x], i) => <div key={i} className={css.event}><span>{t}</span><span>{x}</span></div>)}
      </div>
      <div className={css.foot}>
        <span className={css.sub}>Open</span>
        <Button size={32} onClick={() => useAgents.getState().showFile(fileOf(q, chosen).path)}>Editor</Button>
        <Button size={32} onClick={open("web")}>Browser</Button>
        <Button size={32} onClick={open("term")}>Terminal</Button>
        <Button size={32} onClick={open("files")}>Files</Button>
        <Button size={32} className={css.push} aria-label="All sessions" onClick={allSessions}>Sessions</Button>
      </div>
    </div>
  );
}
