"use client";

import { useEffect, useRef, useState } from "react";
import type { Reason } from "../features/session/engine";
import { useSession } from "../features/session/store";
import css from "./Recovery.module.css";

const CASES: Record<Reason, { title: string; body: string; facts: [boolean, string][] }> = {
  startup: { title: "MOSAIC did not finish starting", body: "The desktop stopped while loading. Your files have not been changed.", facts: [[true, "Your home folder is available"], [false, "The desktop shell stopped during the last start"], [true, "A previous system version is available"]] },
  session: { title: "Your last session could not be restored", body: "The saved window layout is incomplete. You can start fresh and reopen things yourself.", facts: [[true, "Files are where you left them"], [false, "The saved layout for DevPulse cannot be read"], [false, "Running programs cannot be brought back"]] },
  profile: { title: "This profile is not available", body: "Studio keeps its home folder on the drive “ASSETS”, which is not connected.", facts: [[false, "Drive “ASSETS” is not connected"], [true, "Other profiles on this computer work"], [true, "Nothing in the profile has been deleted"]] },
};
const TOOLS: [string, string, string, string][] = [
  ["prev", "Use the previous system version", "Version from 20 November, applied at next restart", "The previous version would be used at the next restart."],
  ["layout", "Set aside the saved layout", "Keeps a copy and starts with a clean desktop", "The saved layout would be set aside, not deleted."],
];

type Opt = { name: string; desc: string; go(): void; primary?: boolean };

// Asleep and off share one dark screen; the three failure cases are previews: no disk or setting is read or changed.
export function Recovery() {
  const phase = useSession((s) => s.phase);
  const reason = useSession((s) => s.reason);
  const st = useSession.getState;
  const [tools, setTools] = useState(false);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState(0);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), [phase]);

  if (phase === "asleep" || phase === "off") {
    const asleep = phase === "asleep";
    return (
      <div className={css.dark}>
        <div role="status" className={css.darkText}>{asleep ? "Asleep. Your session is kept." : "The computer is off."}</div>
        <button ref={first} type="button" className={css.small} onClick={() => st().recover(asleep ? "wake" : "restart")}>{asleep ? "Wake" : "Press power button"}</button>
      </div>
    );
  }
  const c = CASES[reason];
  const safe: Opt = { name: "Start in safe startup mode", desc: "Desktop only. No restored windows, AI off, agents not started.", go: () => st().recover("safe"), primary: reason === "startup" };
  const restart: Opt = { name: "Restart", desc: "Try a normal start again.", go: () => st().recover("restart") };
  const settings: Opt = { name: tools ? "Hide recovery settings" : "Open recovery settings", desc: "Previous system version and saved layouts.", go: () => setTools(!tools) };
  const options: Opt[] = reason === "profile"
    ? [{ name: "Choose another profile", desc: "Return to sign-in.", go: () => st().recover("login"), primary: true },
       { name: "Check again", desc: checked ? `Checked ${checked} ${checked === 1 ? "time" : "times"}. “ASSETS” is still not connected.` : "After connecting the drive.", go: () => setChecked(checked + 1) }, settings]
    : reason === "session" ? [{ name: "Start a fresh session", desc: "Empty desktop. Saved snapshots are kept.", go: () => st().recover("fresh"), primary: true }, safe, restart, settings]
    : [safe, restart, settings];
  return (
    <div className={css.rec}>
      <div className={css.panel}>
        <div className={css.kicker}>MOSAIC recovery</div>
        <h1>{c.title}</h1>
        <p className={css.body}>{c.body}</p>
        <div role="group" aria-label="What happened" className={css.cases}>
          <span>Preview a case</span>
          {(["startup", "session", "profile"] as const).map((id, n) => (
            <button key={id} type="button" className={css.small} aria-pressed={id === reason} onClick={() => { setTools(false); st().toPhase("recovery", { reason: id }); }}>{["Startup failed", "Session not restored", "Profile unavailable"][n]}</button>
          ))}
        </div>
        <div className={css.cols}>
          <div className={css.opts}>
            {options.map((o, i) => (
              <button key={o.name} ref={i === 0 ? first : undefined} type="button" className={css.opt} data-primary={o.primary || undefined} onClick={o.go}><b>{o.name}</b><span>{o.desc}</span></button>
            ))}
            {tools && (
              <div role="region" aria-label="Recovery settings" className={css.tools}>
                <strong>Recovery settings</strong>
                {TOOLS.map(([id, name, desc]) => (
                  <div key={id} className={css.tool}>
                    <span>{name}<span>{desc}</span></span>
                    <button type="button" className={css.small} aria-pressed={!!done[id]} onClick={() => setDone({ ...done, [id]: !done[id] })}>{done[id] ? "Selected" : "Select"}</button>
                  </div>
                ))}
                <div role="status" className={css.small2}>{TOOLS.filter((t) => done[t[0]]).map((t) => t[3]).join(" ")}</div>
              </div>
            )}
          </div>
          <div className={css.facts}>
            <h2>What MOSAIC knows</h2>
            {c.facts.map(([ok, t]) => (
              <div key={t} className={css.fact}><span className={css.dot} data-warn={!ok || undefined} aria-hidden="true" /><span>{ok ? "OK" : "Problem"} · {t}</span></div>
            ))}
            <div className={css.small2}>Illustration of the recovery experience. No disk or system setting is read or changed.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
