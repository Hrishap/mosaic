"use client";

// Source: design/source/HubPrefs.dc.html.
import { useId } from "react";
import { AGENT_IDS, agentName, type AgentId, type Opts, type ProfileId } from "../../features/agents/engine";
import { PROFILES } from "../../features/agents/fixtures";
import { isLive } from "../../features/agents/sessions";
import { useAgents } from "../../features/agents/store";
import { useModes } from "../../features/modes/store";
import { Button } from "../../ui/Button";
import css from "./Hub.module.css";

const SPACES = [["dev", "DevPulse"], ["study", "Thesis"], ["reel", "Demo reel"]] as const;
const NOTES = [["done", "Tell me when a session completes"], ["ask", "Tell me when approval is needed"], ["stop", "Tell me when I stop a session"]] as const;
const DISPLAY = [["layout", "Arrange the workspace when a session opens"], ["spine", "Show running agents on the Spine"]] as const;

export function Prefs() {
  const s = useAgents();
  const uid = useId();
  const modes = useModes((m) => m.list);
  const d = s.draft ?? { def: s.def, ...s.opts };
  // A program that has not been added would be dropped as a default on reload.
  const agents = AGENT_IDS.filter((id) => id !== "agy" && (id !== "custom" || s.st.custom !== "missing"));
  const options = agents.map((id) => <option key={id} value={id}>{agentName(s, id)}{s.st[id] === "ready" ? "" : " (not connected)"}</option>);
  const toggle = (key: (typeof NOTES | typeof DISPLAY)[number][0], name: string) => (
    <div key={key} className={css.prefRow}>
      <span className={css.grow}>{name}</span>
      <button type="button" className={`${css.seg} ${css.onOff}`} aria-pressed={d[key]} aria-label={`${name}: ${d[key] ? "On" : "Off"}`} onClick={() => s.edit({ [key]: !d[key] })}>{d[key] ? "On" : "Off"}</button>
    </div>
  );
  const chips = <K extends "keep" | "text">(key: K, values: Opts[K][], label: (n: Opts[K]) => string) => values.map((n) => (
    <button key={n} type="button" className={css.seg} aria-pressed={d[key] === n} aria-label={label(n)} onClick={() => s.edit({ [key]: n })}>{n}</button>
  ));

  return (
    <div className={css.prefs}>
      <div className={`${css.page} ${css.addPage}`}>
        <h1 className={css.h1small}>Agent preferences</h1>
        <div className={css.prefCols}>
          <div>
            <h2 className={`${css.prefHead} ${css.ruled}`}><label htmlFor={`${uid}def`}>Default agent</label></h2>
            <select id={`${uid}def`} className={css.select} value={d.def} onChange={(e) => s.edit({ def: e.target.value as AgentId })}>{options}</select>
            <h2 className={css.prefHead}>Preferred per workspace</h2>
            {SPACES.map(([id, name]) => (
              <label key={id} className={css.prefRow}>
                <span className={css.grow}>{name}</span>
                <select className={`${css.select} ${css.spaceSelect}`} aria-label={`Preferred agent for ${name}`} value={d.bySpace[id]} onChange={(e) => s.edit({ bySpace: { ...d.bySpace, [id]: e.target.value as AgentId | "" } })}>
                  <option value="">Use the default</option>
                  {options}
                </select>
              </label>
            ))}
            <h2 className={css.prefHead}>Preferred per Adaptive Mode</h2>
            <p className={css.note}>An active mode’s preference comes before the workspace one.</p>
            {modes.map((m) => (
              <label key={m.id} className={css.prefRow}>
                <span className={css.grow}>{m.name}</span>
                <select className={`${css.select} ${css.spaceSelect}`} aria-label={`Preferred agent for ${m.name} mode`} value={d.byMode?.[m.id] ?? m.agent} onChange={(e) => s.edit({ byMode: { ...d.byMode, [m.id]: e.target.value as AgentId | "" } })}>
                  <option value="">Use the default</option>
                  {options}
                  {m.agent && !agents.includes(m.agent) && <option value={m.agent}>{agentName(s, m.agent)} (not connected)</option>}
                </select>
              </label>
            ))}
          </div>
          <div>
            <h2 className={`${css.prefHead} ${css.ruled}`}>Default permission profile</h2>
            <div className={css.segs} role="group" aria-label="Default permission profile">
              {(Object.keys(PROFILES) as ProfileId[]).map((id) => (
                <button key={id} type="button" className={css.seg} aria-pressed={d.profile === id} onClick={() => s.edit({ profile: id })}>{PROFILES[id].name}</button>
              ))}
            </div>
            <p className={css.note}>{d.profile === "custom" ? "Starts from Developer, and you adjust each category when launching." : PROFILES[d.profile].text}</p>
            <h2 className={css.prefHead}>Session notifications</h2>
            {NOTES.map(([key, name]) => toggle(key, name))}
            <h2 className={css.prefHead}>Recent agent history</h2>
            <div className={css.segs}>
              <span className={css.grow}>Sessions kept</span>
              {chips("keep", [5, 10, 25], (n) => `Keep ${n} sessions`)}
              <button type="button" className={css.seg} disabled={!s.sessions.some((q) => !isLive(q))} aria-describedby={`${uid}clear`} onClick={s.clearFinished}>Clear finished</button>
            </div>
            <p id={`${uid}clear`} className={css.note}>Removes completed and stopped sessions. Only the samples come back with Reset.</p>
            <h2 className={css.prefHead}>Display</h2>
            <div className={css.segs}>
              <span className={css.grow}>Terminal text size</span>
              {chips("text", [11, 12, 14], (n) => `Text size ${n}`)}
            </div>
            {DISPLAY.map(([key, name]) => toggle(key, name))}
            <p className={css.desc}>Saved now, used by the agent workspace in a later part.</p>
          </div>
        </div>
      </div>
      <div className={css.prefFoot}>
        <Button aria-describedby={`${uid}reset`} onClick={s.reset}>Reset agent demo data</Button>
        <p id={`${uid}reset`} className={`${css.desc} ${css.resetNote}`}>Restores the sample data. Your agent connections, limits and preferences are lost. Per-mode agent choices are kept in Adaptive Modes. This cannot be undone.</p>
        <p role="status" className={css.status} data-draft={s.draft ? "" : undefined}>{s.draft ? "Unsaved changes" : s.saved ? "Preferences saved" : ""}</p>
        <Button variant="primary" onClick={s.savePrefs}>Save preferences</Button>
      </div>
    </div>
  );
}
