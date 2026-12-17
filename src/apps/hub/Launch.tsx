"use client";

// Source: design/source/HubLaunch.dc.html. Starting a session is simulated: no process or command starts.
import { AGENT_IDS, agentName, cap, type Level, type PermKey, type ProfileId } from "../../features/agents/engine";
import { AGENTS, PROFILES } from "../../features/agents/fixtures";
import { PROJECT_IDS, PROJECTS } from "../../features/agents/scripts";
import { useAgents } from "../../features/agents/store";
import { index } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "./AgentTile";
import { CONNECTION } from "./Home";
import css from "./Hub.module.css";

const WORD: Record<Level, string> = { allow: "Allow", ask: "Ask", off: "Off" };
const CATS: [string, PermKey, Level[]][] = [["Read files", "read", ["allow", "off"]], ["Edit files", "edit", ["allow", "off"]], ["Terminal commands", "run", ["allow", "ask", "off"]]];
const NAMES: [PermKey, string][] = [["read", "Read files"], ["edit", "Edit files"], ["run", "Terminal commands"], ["net", "Internet access"]];
// Reading and editing have no "ask" in a session: anything short of Allow is a refusal.
const word = (key: PermKey, level: Level) => ((key === "read" || key === "edit") && level !== "allow" ? "Deny" : WORD[level]);

/** Items of the DevPulse collection a session or task may be given. Nothing is included unless ticked. */
export function projectContext(memory: Parameters<typeof index>[0], project: string) {
  const files = project === "devpulse" ? index(memory) : [];
  return (memory.colls.find((c) => c.id === "c1")?.items ?? []).flatMap((i) => (i.k === "file" ? files.filter((x) => x.id === i.id) : [])).slice(0, 4);
}

export function Launch() {
  const s = useAgents();
  const memory = useMemory();
  const f = s.form;
  if (!f) return <p className={css.page}>Choose “New session” to describe one.</p>;

  const id = f.agent, st = s.st[id], by = AGENTS[id].by;
  const context = projectContext(memory, f.project);
  const eff = cap(s.limits[id], f.perms);
  const narrowed = NAMES.filter(([k]) => eff[k] !== f.perms[k]).map(([, name]) => name);

  const seg = (label: string, key: PermKey, value: Level) => (
    <button key={value} type="button" className={`${css.seg} ${css.level3}`} aria-pressed={f.perms[key] === value} aria-label={`${label} ${word(key, value)}`}
      onClick={() => { if (f.perms[key] !== value) s.setForm({ perms: { ...f.perms, [key]: value } }); }}>{word(key, value)}</button>
  );

  return (
    <div className={css.launch}>
      <div className={css.launchMain}>
        <h1 className={css.h1small}>New session</h1>
        <h2 className={css.h2}>Agent <span className={css.why}>· {f.why}</span></h2>
        <div className={css.picks}>
          {AGENT_IDS.filter((a) => a !== "agy").map((a) => (
            <button key={a} type="button" className={`${css.pick} ${css.agentPick}`} aria-pressed={a === id}
              style={a === id ? { boxShadow: `inset 0 -4px 0 var(${AGENTS[a].tone})` } : undefined} onClick={() => s.setForm({ agent: a })}>
              <AgentTile id={a} size={30} />
              <span><strong>{agentName(s, a)}</strong><span className={css.pickNote}>{s.st[a] === "missing" ? "Not installed" : CONNECTION[s.st[a]]}</span></span>
            </button>
          ))}
        </div>
        {st !== "ready" && (
          <div role="status" className={css.notReady}>
            <span className={css.grow}>{st === "missing" ? `${agentName(s, id)} is not installed.` : `${agentName(s, id)} needs authentication before it can start.`}</span>
            <Button size={32} variant="amber" onClick={() => s.show("detail", id)}>{st === "missing" ? "Set up" : "Connect"}</Button>
          </div>
        )}

        <h2 className={css.h2}>Project</h2>
        <div className={css.picks}>
          {PROJECT_IDS.map((p) => (
            <button key={p} type="button" className={`${css.pick} ${css.projectPick}`} aria-pressed={p === f.project} onClick={() => s.setForm({ project: p })}>
              <strong>{PROJECTS[p].name}</strong><span className={css.pickNote}>{PROJECTS[p].note}</span>
            </button>
          ))}
        </div>
        <div className={css.launchFields}>
          <label className={css.field}>Working directory<input type="text" className={css.path} spellCheck={false} autoComplete="off" value={f.dir} onChange={(e) => s.setForm({ dir: e.target.value })} /></label>
          <label className={css.field}>Session name<input type="text" autoComplete="off" placeholder="From the task if empty" value={f.name} onChange={(e) => s.setForm({ name: e.target.value })} /></label>
        </div>
        <label className={css.field}>Initial task<textarea rows={2} value={f.task} onChange={(e) => s.setForm({ task: e.target.value })} /></label>

        <h2 className={css.h2}>Permission profile</h2>
        <div role="group" aria-label="Permission profile" className={css.profiles}>
          {(Object.keys(PROFILES) as ProfileId[]).map((p) => (
            <button key={p} type="button" className={css.pick} aria-pressed={f.profile === p} onClick={() => s.setForm({ profile: p })}>
              <strong>{PROFILES[p].name}</strong><span className={css.pickNote}>{PROFILES[p].text}</span>
            </button>
          ))}
        </div>
        {f.profile === "custom" && (
          <div className={css.customCats}>
            {CATS.map(([name, key, levels]) => (
              <div key={key} className={css.catRow}><span className={css.grow}>{name}</span>{levels.map((v) => seg(name, key, v))}</div>
            ))}
          </div>
        )}
        <div className={`${css.segs} ${css.network}`}>
          <span className={css.grow}><strong>Network access preference</strong><span className={css.desc}>Beyond the provider’s own service.</span></span>
          {(["allow", "ask", "off"] as const).map((v) => seg("Network", "net", v))}
        </div>

        <h2 className={css.h2}>Additional project context</h2>
        <p className={css.desc}>{context.length ? "Items from your DevPulse collection in Personal Memory. Nothing is included unless you tick it." : "No approved memory items for this project. Add a note below, or build a collection in Memory."}</p>
        <div className={`${css.segs} ${css.context}`}>
          {context.map((c) => {
            const on = f.context.includes(c.id);
            return (
              <button key={c.id} type="button" className={css.seg} aria-pressed={on} aria-label={`Include ${c.name}`}
                onClick={() => s.setForm({ context: on ? f.context.filter((x) => x !== c.id) : [...f.context, c.id] })}>
                <span aria-hidden="true">{on ? "✓" : "+"} </span>{c.name}
              </button>
            );
          })}
          <button type="button" className={css.link2} onClick={() => memory.show({ section: "context", tab: "colls", coll: "c1" })}>Open Memory</button>
        </div>
        <label className={css.field}>Note for the agent (optional)<input type="text" autoComplete="off" value={f.note} onChange={(e) => s.setForm({ note: e.target.value })} /></label>
      </div>

      <aside className={css.able} aria-labelledby="launch-able">
        <div className={css.ableBody}>
          <h2 id="launch-able">This session will be able to</h2>
          <ul className={css.perms}>
            {NAMES.map(([k, name]) => (
              <li key={k}><span className={css.grow}>{name}</span><strong className={css.level4} data-level={eff[k]}>{word(k, eff[k])}</strong></li>
            ))}
          </ul>
          {narrowed.length > 0 && (
            <p role="status" className={css.capped}>Narrowed by {agentName(s, id)}’s access settings: {narrowed.join(", ")}. <button type="button" onClick={() => s.show("detail", id)}>Change</button></p>
          )}
          <p className={css.folder}>Folder<span className={css.path}>{f.dir}</span></p>
          {!s.share[id] && (
            <button type="button" className={css.share} aria-pressed={f.share} onClick={() => s.setForm({ share: !f.share })}>
              <span aria-hidden="true">{f.share ? "☑" : "☐"} </span>Send prompts, code it reads and command output to {by}
            </button>
          )}
          <p className={css.note}>{s.share[id] || f.share ? `Prompts, code it reads and command output go to ${by}.` : `Nothing is sent to ${by} unless you allow it.`} Other external data sharing stays off.</p>
        </div>
        {s.formError && <p role="alert" className={css.error}>{s.formError}</p>}
        <Button size={46} variant="primary" onClick={() => s.start(context.filter((c) => f.context.includes(c.id)).map((c) => c.name))}>Start Session</Button>
        <Button onClick={() => s.show("home")}>Cancel</Button>
        <p className={css.note}>Simulated: no process or command starts.</p>
      </aside>
    </div>
  );
}
