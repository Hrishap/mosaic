"use client";

// Source: design/source/LayerApproval.dc.html. Everything asked here is simulated; the answer rules live in features/agents.
import { useId, useRef, type KeyboardEvent } from "react";
import { AgentTile } from "../apps/hub/AgentTile";
import { agentName, cap, type Level } from "../features/agents/engine";
import { AGENTS, PROFILES } from "../features/agents/fixtures";
import { useAgents, type AgentSheet as Question } from "../features/agents/store";
import { useSession } from "../features/session/store";
import { useShell } from "../store/shell";
import { Button } from "../ui/Button";
import css from "./AgentSheet.module.css";
import { usePanelFocus } from "./focus";

const BADGE: Record<Level, string> = { allow: "Allowed", ask: "Asks", off: "Blocked" };
type Row = { k: string; v: string; badge?: string; hot?: boolean };

/** Not modal and never answered by itself: a lock, a session screen or an open layer takes it down until the desktop is back. */
export function AgentSheet() {
  const q = useAgents((s) => s.sheet);
  const here = useSession((s) => s.phase === "desktop");
  const covered = useShell((s) => !!s.layer);
  // A session's request has its own sheet, not built yet: it must never fall through to the install or locate one.
  return q && q.kind !== "session" && here && !covered ? <Sheet key={`${q.kind}-${q.agent}`} q={q} /> : null;
}

function Sheet({ q }: { q: Exclude<Question, { kind: "session" }> }) {
  const s = useAgents();
  const uid = useId();
  const later = useRef<HTMLButtonElement>(null);
  // Focus starts on "Decide later", so Enter never approves.
  usePanelFocus(later, "[data-hub-scroll]", '[data-spine-app="hub"]');

  const id = q.agent, a = AGENTS[id], name = agentName(s, id);
  const by = id === "custom" ? "your program" : a.by;
  const p = cap(s.limits[id], PROFILES.developer.perms!);
  const c: { kind: string; title: string; sub: string; command: string; cwd: string; rows: Row[]; warning: string; yes: string; no: string } =
    q.kind === "grant" ? {
      kind: "workspace access",
      title: `Let ${name} work in DevPulse?`,
      sub: `${id === "custom" ? "Your own program." : `A third-party agent by ${by}.`} Check what it can reach before its first session.`,
      command: "Workspace: DevPulse",
      cwd: "You can change any of this later in Agent Hub.",
      rows: [
        { k: "Project folders", v: "~/Projects/devpulse. Nothing else on this computer.", badge: BADGE[p.read] },
        { k: "Read and edit files", v: p.edit === "allow" ? "Edits files inside the project." : "Reads only. Editing is blocked.", badge: BADGE[p.edit] },
        { k: "Terminal commands", v: p.run === "off" ? "Commands are blocked." : "Each command asks first.", badge: BADGE[p.run] },
        { k: "Internet access", v: "Anything beyond the provider’s own service.", badge: BADGE[p.net] },
        { k: "External data sharing", v: `Prompts, code it reads and command output are sent to ${by} under ${by}’s terms.`, badge: "Asking now", hot: true },
      ],
      warning: `Data that has been sent to ${by} cannot be recalled by MOSAIC.`,
      yes: "Allow access",
      no: "Don’t allow",
    } : q.kind === "install" ? {
      kind: "install software",
      title: `Install ${name}?`,
      sub: `This is ${by}’s published installer. MOSAIC does not make or modify it.`,
      command: `$ ${a.install}`,
      cwd: "runs as your user, no administrator rights requested · simulated, nothing is downloaded or run",
      rows: [
        { k: "Source", v: `${by}${id === "gemini" ? " package on the npm registry" : " install script over HTTPS"}`, badge: "Asking now", hot: true },
        { k: "Writes to", v: "Your home folder", badge: "Asking now" },
        { k: "Internet access", v: "Needed to download", badge: "Asking now" },
        { k: "Project folders", v: "None. Access is a separate decision.", badge: "Blocked" },
        ...(id === "gemini" ? [{ k: "Account needed", v: "Code Assist Standard or Enterprise, or a paid API key. Personal Google AI plans are no longer served.", badge: "Asks" }] : []),
      ],
      warning: "Check the command against the provider’s documentation if you are unsure.",
      yes: "Run installer",
      no: "Cancel",
    } : {
      kind: "locate a program",
      title: `Use this ${name} install?`,
      sub: "Sample result of choosing a file. MOSAIC will start it only when you launch the agent.",
      command: id === "gemini" ? "/usr/local/bin/gemini" : `~/.local/bin/${a.cmd}`,
      cwd: "selected by you · simulated",
      rows: [
        { k: "Publisher", v: "Not verified by MOSAIC in this prototype", badge: "Asks", hot: true },
        { k: "Project folders", v: "None until you grant them", badge: "Blocked" },
      ],
      warning: "Only choose a program you installed from the provider.",
      yes: "Use this file",
      no: "Cancel",
    };

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault(); // the desktop's own Escape must not also act
    s.answer("later");
  };

  return (
    <div role="alertdialog" aria-labelledby={`${uid}title`} aria-describedby={`${uid}sub`} className={css.sheet} onKeyDownCapture={onKey}>
      <div aria-hidden="true" className={css.hazard} />
      <div className={css.head}>
        <AgentTile id={id} size={60} />
        <div className={css.grow}>
          <p className={css.kind}>MOSAIC system request · {c.kind} · simulated</p>
          <h2 id={`${uid}title`} className={css.title}>{c.title}</h2>
          <p id={`${uid}sub`} className={css.sub}>{c.sub}</p>
        </div>
      </div>
      <div className={css.body} tabIndex={0} role="group" aria-label="Request details">
        <div className={css.command} data-theme="dark">{c.command}<p>{c.cwd}</p></div>
        <dl className={css.rows}>
          {c.rows.map((r) => (
            <div key={r.k} data-hot={r.hot || undefined}>
              <dt>{r.k}</dt>
              <dd>{r.v}</dd>
              <dd className={css.badge} data-badge={r.badge}>{r.badge}</dd>
            </div>
          ))}
        </dl>
        <p className={css.warning}>{c.warning}</p>
      </div>
      <div className={css.actions}>
        <Button size={46} className={css.deny} onClick={() => s.answer("no")}>{c.no}</Button>
        <Button size={46} className={css.later} ref={later} onClick={() => s.answer("later")}>Decide later</Button>
        <span className={css.grow} />
        <Button size={46} variant="amber" onClick={() => s.answer("yes")}>{c.yes}</Button>
      </div>
    </div>
  );
}
