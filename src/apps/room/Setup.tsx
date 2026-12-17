"use client";

// Source: design/source/RoomSetup.dc.html. Six steps to a room. Nothing is created on disk and no agent starts.
import type { CSSProperties } from "react";
import { cap } from "../../features/agents/engine";
import { AGENTS, PROFILES } from "../../features/agents/fixtures";
import { useAgents } from "../../features/agents/store";
import { useMemory } from "../../features/memory/store";
import { addSlot, branchOf, patchSlot, PRIORITIES, projectsOf, removeSlot, switchProject, toggleDep, type Slot } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "../hub/AgentTile";
import { projectContext } from "../hub/Launch";
import css from "./Room.module.css";

const STEPS: [label: string, intro: string][] = [
  ["Select project", "Where the agents will work."],
  ["Name the room", "So you can find it again."],
  ["Select agents", "Add agents from your Agent Hub. One provider can run more than one independent session."],
  ["Assign tasks", "One task for each agent session. A task that starts after another waits for it."],
  ["Configure isolation", "How the agents stay out of each other’s way."],
  ["Review and start", "Check everything before the agents begin."],
];
const WORD = { allow: "Allow", ask: "Ask first", off: "Off" };
const edge = (agent: Slot["agent"]) => ({ "--agent": `var(${AGENTS[agent].tone})` }) as CSSProperties;

export function Setup() {
  const s = useRooms();
  const agents = useAgents();
  const memory = useMemory();
  const d = s.draft;
  if (!d) return null;
  const projects = projectsOf(s.projects);
  const p = projects[d.project];
  const step = d.step;
  const go = (n: number) => s.edit((x) => (n > 2 && !x.name.trim() ? { ...x, step: 2, err: "Give the room a name." } : { ...x, step: n, err: "" }));
  const context = projectContext(memory, d.project);
  const nameOf = (key: string) => { const i = d.agents.findIndex((g) => g.key === key); return i < 0 ? "" : `Task ${i + 1} · ${AGENTS[d.agents[i].agent].name}`; };
  const field = (key: "newName" | "name" | "desc" | "objective") => ({ value: d[key], onChange: (e: { target: { value: string } }) => s.edit((x) => ({ ...x, err: "", [key]: e.target.value })) });
  const picks = (["claude", "gemini", "codex", "custom"] as const).filter((a) => a !== "custom" || agents.st.custom === "ready");

  return (
    <div className={`${css.root} ${css.setup}`}>
      <nav aria-label="Room setup steps" className={css.rail}>
        <h2 className={css.railTitle}>New Agent Room</h2>
        {STEPS.map(([label], i) => (
          <button key={label} type="button" className={css.step} aria-current={step === i + 1 ? "step" : undefined} onClick={() => go(i + 1)}>
            <span className={css.num} data-done={step > i + 1 || undefined}>{step > i + 1 ? "✓" : i + 1}</span>{label}
          </button>
        ))}
        <p className={css.railNote}>Prototype: nothing is created on disk and no agent starts.</p>
      </nav>
      <div className={css.col}>
        <div className={css.scroll} tabIndex={0} role="region" aria-label={STEPS[step - 1][0]}>
          <h1 className={css.h1}>{STEPS[step - 1][0]}</h1>
          <p className={css.intro}>{STEPS[step - 1][1]}</p>

          {step === 1 && (
            <>
              {Object.values(projects).map((x) => (
                <button key={x.id} type="button" className={css.pick} aria-pressed={x.id === d.project} onClick={() => s.edit((y) => switchProject(y, x.id, projects))}>
                  <span className={css.pickName}>{x.name}</span>
                  <span className={`${css.grow} ${css.mono}`}>{x.dir}<br />branch {x.branch} @ {x.head}</span>
                  <span className={css.pickNote}>{x.note}</span>
                </button>
              ))}
              <div className={css.row}>
                <label className={`${css.field} ${css.grow}`}>Create project<input type="text" placeholder="Project name" {...field("newName")} /></label>
                <Button size={32} onClick={s.newProject}>Create sample project</Button>
              </div>
            </>
          )}

          {step === 2 && (
            <div className={css.names}>
              <label className={css.field}>Room name<input type="text" placeholder="API improvement" {...field("name")} /></label>
              <label className={css.field}>Description<input type="text" placeholder="Optional" {...field("desc")} /></label>
              <label className={css.field}>Overall objective<textarea rows={3} placeholder="What should be true when the room is finished?" {...field("objective")} /></label>
            </div>
          )}

          {step === 3 && (
            <>
              {picks.map((id) => {
                const ready = agents.st[id] === "ready", usable = ready && agents.share[id];
                const inRoom = d.agents.filter((g) => g.agent === id).length;
                const name = AGENTS[id].name;
                return (
                  <div key={id} className={css.agent} data-in={inRoom > 0 || undefined} style={edge(id)}>
                    <AgentTile id={id} size={40} />
                    <div className={css.grow}>
                      <p className={css.strong}>{name} <span className={css.mu}>by {AGENTS[id].by}</span></p>
                      <p className={css.mu}>{usable ? "Available" : ready ? "Turn on sending content in Agent Hub" : "Not available until connected"}{inRoom > 0 && ` · ${inRoom} in this room`}</p>
                    </div>
                    <span className={css.conn} data-ok={usable || undefined}>{!ready ? "Not connected" : agents.share[id] ? "Connected" : "Sharing off"}</span>
                    {!usable && <Button size={32} variant="amber" aria-label={`Connect ${name}`} onClick={() => agents.openHub("detail", id)}>Connect</Button>}
                    <Button size={32} disabled={!usable} aria-label={inRoom ? `Add another session of ${name}` : `Add ${name}`} onClick={() => s.edit((x) => addSlot(x, id))}>{inRoom ? "Add another session" : "Add"}</Button>
                  </div>
                );
              })}
              <h2 className={css.h2}>In this room <span className={css.mu}>· {d.agents.length} {d.agents.length === 1 ? "session" : "sessions"}</span></h2>
              {!d.agents.length && (
                <div className={css.box}>No agents yet. Add one above, or create the room empty and add tasks later. <Button size={32} onClick={s.empty}>Create empty room</Button></div>
              )}
              <ul className={css.row}>
                {d.agents.map((g, i) => {
                  const n = d.agents.slice(0, i + 1).filter((x) => x.agent === g.agent).length;
                  return (
                    <li key={g.key} className={css.chosen} style={edge(g.agent)}>
                      <AgentTile id={g.agent} size={30} />
                      <span><strong>{AGENTS[g.agent].name}</strong><br /><span className={css.mu}>session {n}</span></span>
                      <Button size={32} aria-label={`Remove ${AGENTS[g.agent].name} session ${n}`} onClick={() => s.edit((x) => removeSlot(x, g.key))}>Remove</Button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {step === 4 && d.agents.map((g, i) => {
            const t = `Task ${i + 1}`;
            const set = (patch: Partial<Slot>) => s.edit((x) => patchSlot(x, g.key, patch));
            const text = (key: "title" | "text" | "expect" | "files") => ({ value: g[key], onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }) });
            return (
              <div key={g.key} role="group" aria-label={`${t} · ${AGENTS[g.agent].name}`} className={css.task} style={edge(g.agent)}>
                <div className={css.row}>
                  <AgentTile id={g.agent} size={30} />
                  <strong className={css.grow}>{t} · {AGENTS[g.agent].name}</strong>
                  <span className={css.mu}>Priority</span>
                  {PRIORITIES.map((pr) => <button key={pr} type="button" className={css.seg} aria-pressed={g.priority === pr} aria-label={`${t} priority ${pr}`} onClick={() => set({ priority: pr })}>{pr}</button>)}
                </div>
                <div className={css.taskFields}>
                  <label className={css.field}>Title<input type="text" aria-label={`${t} title`} {...text("title")} /></label>
                  <label className={`${css.field} ${css.tall}`}>Detailed instructions<textarea aria-label={`${t} instructions`} {...text("text")} /></label>
                  <label className={css.field}>Expected output<input type="text" aria-label={`${t} expected output`} {...text("expect")} /></label>
                  <label className={css.field}>Relevant files, if known<input type="text" className={css.mono} aria-label={`${t} relevant files`} {...text("files")} /></label>
                </div>
                <div className={css.row}>
                  <span className={css.label}>Project context</span>
                  {context.map((c) => {
                    const on = g.context.includes(c.name);
                    return <button key={c.id} type="button" className={css.seg} aria-pressed={on} aria-label={`${t} include ${c.name}`} onClick={() => set({ context: on ? g.context.filter((x) => x !== c.name) : [...g.context, c.name] })}>{on ? "✓ " : "+ "}{c.name}</button>;
                  })}
                  {!context.length && <span className={css.mu}>No approved memory items for this project.</span>}
                </div>
                <div className={css.row}>
                  <span className={css.label}>Starts after</span>
                  {d.agents.filter((o) => o.key !== g.key).map((o) => {
                    const on = g.deps.includes(o.key);
                    return <button key={o.key} type="button" className={css.seg} aria-pressed={on} aria-label={`${t} starts after ${nameOf(o.key)}`} onClick={() => s.edit((x) => toggleDep(x, g.key, o.key))}>{on ? "✓ " : "+ "}{nameOf(o.key)}</button>;
                  })}
                  <span className={css.mu}>{d.agents.length < 2 ? "Only one task." : g.deps.length ? "Waits until finished." : "Starts right away."}</span>
                </div>
              </div>
            );
          })}

          {step === 5 && (
            <>
              <div className={css.isolation}>
                <div className={css.basePanel}>
                  <p className={css.mu}>Base project · stays untouched</p>
                  <p className={css.pickName}>{p.name}</p>
                  <p className={css.mono}>{p.dir}<br />{p.branch} @ {p.head}</p>
                  <p className={css.mu}>Only a merge that you confirm changes this branch.</p>
                </div>
                <ul className={`${css.grow} ${css.copies}`}>
                  {d.agents.map((g) => (
                    <li key={g.key} className={css.copy} style={edge(g.agent)}>
                      <AgentTile id={g.agent} size={30} />
                      <span className={css.mono}><strong>{branchOf(g)}</strong><br />{p.dir}.worktrees/{branchOf(g).replace("agent/", "")}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <p className={css.ruled}>Each agent gets its own working copy on its own branch, so agents cannot overwrite one another’s files. If two of them change the same file, MOSAIC shows the overlap and waits for you to choose.</p>
              <p className={css.mu}>These Git worktrees are a simulated representation. No Git command runs.</p>
            </>
          )}

          {step === 6 && (
            <>
              <dl className={css.facts}>
                {([
                  ["Project", `${p.name} · ${p.dir}`, 1], ["Room name", d.name || "Missing", 2], ["Objective", d.objective || "None given", 2],
                  ["Agents", d.agents.map((g) => AGENTS[g.agent].name).join(", ") || "None", 3], ["Isolation", `One simulated worktree per task, from ${p.branch} @ ${p.head}`, 5],
                ] as const).map(([k, v, n]) => (
                  <div key={k}><dt className={css.mu}>{k}</dt><dd>{v}</dd><dd><button type="button" className={css.back} aria-label={`Edit ${k.toLowerCase()}`} onClick={() => go(n)}>Edit</button></dd></div>
                ))}
              </dl>
              <h2 className={css.h2}>Agents, tasks, outputs and permissions</h2>
              {d.agents.map((g) => {
                // A room grants read and its own copy; commands, internet and other folders ask. Agent limits narrow that.
                const eff = cap(agents.limits[g.agent], PROFILES.developer.perms!);
                const rows: [string, string, string][] = [
                  ["Read project", eff.read === "allow" ? "Allow" : "Off", eff.read], ["Edit own copy", eff.edit === "allow" ? "Allow" : "Off", eff.edit],
                  ["Commands", WORD[eff.run], eff.run], ["Other folders, internet", eff.net === "off" ? "Folders ask · net off" : "Ask first", eff.net === "off" ? "off" : "ask"],
                ];
                return (
                  <div key={g.key} className={css.summary} style={edge(g.agent)}>
                    <AgentTile id={g.agent} size={30} />
                    <div className={css.grow}>
                      <strong>{AGENTS[g.agent].name} · {g.title || "Untitled task"}</strong>
                      <p className={css.mu}>Output: {g.expect || "Not stated"}</p>
                      <p className={`${css.mu} ${css.mono}`}>{branchOf(g)}{g.deps.length > 0 && ` · after ${g.deps.map(nameOf).join(", ")}`}</p>
                    </div>
                    <dl className={css.perms}>
                      {rows.map(([k, v, level]) => <div key={k}><dt className={css.mu}>{k}</dt><dd data-level={level}>{v}</dd></div>)}
                    </dl>
                  </div>
                );
              })}
              <p className={css.mu}>A permission you give one agent never applies to another. Prompts, code read and command output go to each agent’s provider.</p>
            </>
          )}
        </div>
        {d.err && <p role="alert" className={css.alert}>{d.err}</p>}
        <div className={css.foot}>
          <Button size={32} onClick={s.cancel}>Cancel</Button>
          <span className={css.grow} />
          {step > 1 && <Button size={32} onClick={() => go(step - 1)}>{step === 6 ? "Edit" : "Back"}</Button>}
          {step < 6 && <Button size={40} variant="primary" onClick={() => go(step + 1)}>Next: {STEPS[step][0].toLowerCase()}</Button>}
          {step === 6 && <Button size={46} variant="primary" onClick={s.start}>Start Agent Room</Button>}
        </div>
      </div>
    </div>
  );
}
