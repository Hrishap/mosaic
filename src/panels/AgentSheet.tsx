"use client";

// Source: design/source/LayerApproval.dc.html. Everything asked here is simulated; the answer rules live in features/agents and features/rooms.
import { useId, useRef, type KeyboardEvent } from "react";
import { AgentTile } from "../apps/hub/AgentTile";
import { agentName, cap, type Level } from "../features/agents/engine";
import { AGENTS, PROFILES } from "../features/agents/fixtures";
import { useAgents, type AgentSheet as Question } from "../features/agents/store";
import { PROJECTS, SCRIPTS } from "../features/agents/scripts";
import type { Session } from "../features/agents/sessions";
import { projectsOf, type Room, type Task } from "../features/rooms/engine";
import { scriptFor, type NeedCat } from "../features/rooms/scripts";
import { useRooms } from "../features/rooms/store";
import { useSession } from "../features/session/store";
import { useShell } from "../store/shell";
import { Button } from "../ui/Button";
import css from "./AgentSheet.module.css";
import { usePanelFocus } from "./focus";

const BADGE: Record<Level, string> = { allow: "Allowed", ask: "Asks", off: "Blocked" };
type Row = { k: string; v: string; badge?: string; hot?: boolean };
const CATEGORY = { run: ["Terminal commands", "terminal command"], net: ["Internet access", "internet access"], edit: ["Edit files", "protected file change"], folder: ["Project folders", "folder access"] } as const;

/** Only for a waiting session: the caller has checked. */
function sessionCopy(q: Session, name: string) {
  const need = SCRIPTS[q.project][q.i].need!, P = PROJECTS[q.project], [category, kind] = CATEGORY[need.cat];
  const rows: Row[] = [
    { k: "Requesting agent", v: `${name} by ${AGENTS[q.agent].by} · session “${q.name}”` },
    { k: "Action", v: need.title.charAt(0).toUpperCase() + need.title.slice(1) },
    { k: "Target project", v: `${P.name} · ${P.dir}` },
    { k: "Permission category", v: category, badge: "Asking now", hot: true },
    { k: "Current access", v: q.req!.setting },
    { k: "Potential impact", v: need.impact },
  ];
  return {
    kind,
    title: `${name} wants to ${need.title}`,
    sub: `It is waiting. Nothing happens until you answer. Reason given: ${need.reason}`,
    command: `${need.cat === "run" || need.cat === "net" ? "$ " : ""}${need.cmd}`,
    cwd: `Working directory ${q.dir} · sample request, nothing will really run`,
    rows,
    warning: `Allow once covers only this action. Allow in this session covers later ${category.toLowerCase()} requests from this session until it ends.`,
    yes: "Allow once",
    no: "Deny",
    always: "Allow in this session",
  };
}

const ROOM_CATEGORY: Record<NeedCat, string> = { run: "Terminal commands", net: "Internet access", folder: "Read a folder outside the project" };

/** Only for a waiting task: the caller has checked. */
function roomCopy(r: Room, t: Task, name: string, own: Parameters<typeof projectsOf>[0], off: boolean) {
  const need = scriptFor(r.project, t).steps[t.i].need!, P = projectsOf(own)[r.project], category = ROOM_CATEGORY[need.cat];
  const rows: Row[] = [
    { k: "Requesting agent", v: `${name} by ${AGENTS[t.agent].by}` },
    { k: "Task", v: `${t.title} · room “${r.name}”` },
    { k: "Target", v: `${need.target} · ${P.name} · ${r.branch}` },
    { k: "Permission required", v: category, badge: "Asking now", hot: true },
    { k: "Reason", v: need.reason },
    { k: "Possible consequences", v: need.impact },
  ];
  return {
    kind: `Agent Room · ${category.toLowerCase()}`,
    title: `${name} wants to ${need.title}`,
    sub: "Its lane is paused. Other agents keep working. Nothing happens until you answer.",
    command: `${need.cat === "run" ? "$ " : ""}${need.target}`,
    cwd: `Working copy ${P.dir}.worktrees/${t.branch.replace("agent/", "")} · sample request, nothing will really run`,
    rows,
    warning: `This answer applies to ${name} only. No other agent receives the permission. Allow in this room covers this agent’s later ${category.toLowerCase()} requests here.`,
    yes: off ? "" : "Allow once",
    no: "Deny",
    always: off ? undefined : "Allow in this room",
  };
}

type RoomQuestion = { kind: "room"; rid: string; tid: string };

/** Not modal and never answered by itself: a lock, a session screen or an open layer takes it down until the desktop is back. An agent question comes before a room one. */
export function AgentSheet() {
  const q = useAgents((s) => s.sheet);
  const room = useRooms((s) => s.asking);
  const waiting = useRooms((s) => (s.asking ? s.rooms.find((r) => r.id === s.asking!.rid)?.tasks.find((t) => t.id === s.asking!.tid && t.st === "waiting") : undefined));
  const here = useSession((s) => s.phase === "desktop");
  const covered = useShell((s) => !!s.layer);
  // A request that ended takes its sheet with it.
  const asking = useAgents((s) => (q?.kind === "session" ? s.sessions.find((x) => x.id === q.sid && x.phase === "waiting") : undefined));
  if (!here || covered) return null;
  if (!q || (q.kind === "session" && !asking)) return room && waiting ? <Sheet key={`${room.rid}-${room.tid}-${waiting.i}`} q={{ kind: "room", ...room }} /> : null;
  return <Sheet key={q.kind === "session" ? `${q.sid}-${asking!.i}` : `${q.kind}-${q.agent}`} q={q} />;
}

function Sheet({ q }: { q: Question | RoomQuestion }) {
  const s = useAgents();
  const rooms = useRooms();
  const r = q.kind === "room" ? rooms.rooms.find((x) => x.id === q.rid) : undefined;
  const t = q.kind === "room" ? r?.tasks.find((x) => x.id === q.tid) : undefined;
  const uid = useId();
  const later = useRef<HTMLButtonElement>(null);
  // Focus starts on "Decide later", so Enter never approves.
  const app = q.kind === "session" ? "agent" : q.kind === "room" ? "room" : "hub";
  usePanelFocus(later, app === "agent" ? "[data-agent-body]" : app === "room" ? "[data-room-frame]" : "[data-hub-scroll]", `[data-spine-app="${app}"]`);

  const id = q.kind === "room" ? t!.agent : q.agent, a = AGENTS[id], name = agentName(s, id);
  const by = id === "custom" ? "your program" : a.by;
  const p = cap(s.limits[id], PROFILES.developer.perms!);
  const c: { kind: string; title: string; sub: string; command: string; cwd: string; rows: Row[]; warning: string; yes: string; no: string; always?: string } =
    q.kind === "room" ? roomCopy(r!, t!, name, rooms.projects, scriptFor(r!.project, t!).steps[t!.i].need!.cat !== "folder" && s.limits[id]?.[scriptFor(r!.project, t!).steps[t!.i].need!.cat as "run" | "net"] === "off") : q.kind === "session" ? sessionCopy(s.sessions.find((x) => x.id === q.sid)!, name) : q.kind === "grant" ? {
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

  const reply = (v: "yes" | "no" | "later") =>
    q.kind === "room" ? rooms.decide(v === "yes" ? "once" : v === "no" ? "deny" : "later") : q.kind === "session" ? s.decide(v === "yes" ? "once" : v === "no" ? "deny" : "later") : s.answer(v);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault(); // the desktop's own Escape must not also act
    reply("later");
  };

  return (
    <>
      <div aria-hidden="true" className={css.veil} data-testid="sheet-veil" />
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
                {r.badge && <dd className={css.badge} data-badge={r.badge}>{r.badge}</dd>}
              </div>
            ))}
          </dl>
          <p className={css.warning}>{c.warning}</p>
        </div>
        <div className={css.actions}>
          <Button size={46} className={css.deny} onClick={() => reply("no")}>{c.no}</Button>
          <Button size={46} className={css.later} ref={later} onClick={() => reply("later")}>Decide later</Button>
          <span className={css.grow} />
          {c.always && <Button size={46} onClick={() => (q.kind === "room" ? rooms.decide("room") : s.decide("always"))}>{c.always}</Button>}
          {c.yes && <Button size={46} variant="amber" onClick={() => reply("yes")}>{c.yes}</Button>}
        </div>
      </div>
    </>
  );
}
