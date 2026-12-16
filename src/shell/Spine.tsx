"use client";

import type { CSSProperties } from "react";
import { FICTIONAL_NOW, formatClock } from "../sim/clock";
import { unreadCount, useNotify } from "../features/notify/store";
import { agentName } from "../features/agents/engine";
import { AGENTS, PHASE } from "../features/agents/fixtures";
import { isOpen } from "../features/agents/sessions";
import { useAgents } from "../features/agents/store";
import { useMemory } from "../features/memory/store";
import { online, useQuick } from "../features/quick/store";
import { CATALOG, type SoftId } from "../features/software/fixtures";
import { useSoftware } from "../features/software/store";
import { useShell } from "../store/shell";
import { APPS } from "./apps";
import { activeApp } from "./engine";
import type { AppId } from "./types";
import css from "./Spine.module.css";

// Source: Desktop.dc.html destDef (~2937). A button with no app or layer shows the desktop.
const DESTS: { id: string; label: string; d: string; app?: AppId; layer?: "spaces" | "search" | "command"; tone?: "mint" | "amb" }[] = [
  { id: "home", label: "Show desktop", d: "M3 11L12 3L21 11V21H14V15H10V21H3Z" },
  { id: "spaces", label: "Spaces", d: "M2 3H14V12H2ZM16 3H22V17H16ZM2 14H8V21H2ZM10 14H14V19H22V21H10Z", layer: "spaces" },
  { id: "agents", label: "Agent Hub", d: "M3 3H21V21H3ZM6 8V10.500L7.500 12L6 13.500V16L10 12ZM12 14V17H18V14Z", app: "hub" },
  { id: "search", label: "Search · Ctrl K", d: "M3 3H16V16H3ZM6 6V13H13V6ZM15 17L17 15L22 20L20 22Z", layer: "search" },
  { id: "command", label: "MOSAIC AI · Ctrl Space", d: "M3 3H21V9H9V21H3ZM12 12H21V21H12Z", layer: "command", tone: "mint" },
  { id: "memory", label: "Memory", d: "M3 4H21V8H3ZM5 10H19V14H5ZM7 16H17V20H7Z", app: "memory" },
  { id: "modes", label: "Modes", d: "M2 2H13V13H2ZM15 2H22V9H15ZM15 11H22V22H15ZM2 15H13V22H2Z", app: "modes" },
  { id: "ledger", label: "Action History", d: "M4 3H8V21H4ZM11 5H21V9H11ZM11 15H18V19H11Z", app: "ledger" },
  { id: "safe", label: "Safe Space", d: "M3 3H9V6H6V9H3ZM15 3H21V9H18V6H15ZM3 15H6V18H9V21H3ZM18 15H21V21H15V18H18ZM9 9H15V15H9Z", app: "safe", tone: "amb" },
];
const APP_ORDER = Object.keys(APPS) as AppId[];

// The window becomes focusable only after the restore renders.
export const focusWindow = (app: AppId) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="win-${app}"] button`)?.focus());

// A catalogue app opens through its store, which records the use; Memory through its own, which resumes scans. Opening focuses and restores; never closes or moves.
export const launch = (app: AppId) => {
  if (app.startsWith("x-")) useSoftware.getState().open(app.slice(2) as SoftId);
  else if (app === "memory") useMemory.getState().show();
  else useShell.getState().open(app);
  focusWindow(app);
};

export function Spine() {
  const wins = useShell((s) => s.sets[s.current]);
  const panel = useShell((s) => s.panel);
  const layer = useShell((s) => s.layer);
  const UNREAD = useNotify(unreadCount);
  const badge = UNREAD > 9 ? "9+" : UNREAD; // also in the clock's label, which must contain the visible text
  const act = activeApp(wins);
  const q = useQuick();
  const net = q.airplane ? "airplane mode" : online(q) ? "Wi-Fi connected" : "Wi-Fi off or not connected";
  const status = `${net}, ${q.muted ? "sound muted" : "sound on"}${q.focus ? ", Focus on" : ""}, battery 82 percent`;
  const st = useShell.getState;
  // History, Memory, Safe Space, Modes and Agent Hub have their own buttons above, so they get no second tile (Desktop.dc.html spineIds).
  const soft = useSoftware((s) => s.apps);
  const pinned = (a: AppId) => {
    const id = a.startsWith("x-") ? (a.slice(2) as SoftId) : null;
    return !!id && !!soft[id]?.pin && !CATALOG[id].noOpen;
  };
  const tiles = APP_ORDER.filter((a) => a !== "ledger" && a !== "settings" && a !== "safe" && a !== "memory" && a !== "modes" && a !== "hub" && a !== "session" && (pinned(a) || wins.some((w) => w.app === a)));
  const ag = useAgents();
  const live = ag.opts.spine ? ag.sessions.filter(isOpen).slice(0, 3) : [];
  // The unread badge makes the clock 24 px taller, which the 288 px for tiles has to give back.
  const rh = Math.min(44, Math.floor((UNREAD > 0 ? 264 : 288) / Math.max(1, tiles.length + live.length)));
  const { hh, mm, day } = formatClock(FICTIONAL_NOW);

  return (
    <nav aria-label="Spine" className={css.spine}>
      <button type="button" className={`${css.btn} ${css.logo}`} data-launcher="" aria-haspopup="dialog" aria-expanded={layer === "launcher"} onClick={() => st().setLayer(layer === "launcher" ? null : "launcher")} aria-label="Applications">
        <svg width="36" height="36" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M0 0H19V13H0Z" fill="var(--mint)" />
          <path d="M22 0H32V22H22Z" fill="var(--tx)" />
          <path d="M0 16H10V32H0Z" fill="var(--tx)" />
          <path d="M13 16H19V25H32V32H13Z" fill="var(--mu)" />
          <path d="M13 13H19L13 19Z" fill="var(--amb)" />
        </svg>
        <span className={css.tip} aria-hidden="true">Applications</span>
      </button>
      {DESTS.map((d) => (
        <button
          key={d.id}
          data-spine-app={d.app}
          type="button"
          className={`${css.btn} ${css.dest}`}
          data-tone={d.tone}
          aria-label={d.label}
          aria-current={d.app && d.app === act && !layer ? "true" : undefined}
          aria-haspopup={d.layer ? "dialog" : undefined}
          aria-expanded={d.layer ? layer === d.layer : undefined}
          onClick={d.layer ? () => st().setLayer(layer === d.layer ? null : d.layer!) : d.app ? () => launch(d.app!) : () => { st().setLayer(null); wins.forEach((w) => st().minimize(w.app)); }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d={d.d} fill="currentColor" fillRule="evenodd" /></svg>
          <span className={css.tip} aria-hidden="true">{d.label}</span>
        </button>
      ))}
      <div className={css.rule} aria-hidden="true" />
      {live.map((q) => {
        const label = `${agentName(ag, q.agent)} · ${PHASE[q.phase][0].toLowerCase()} · ${q.name}`;
        const side = Math.min(28, rh - 6);
        return (
          <button
            key={q.id}
            type="button"
            className={`${css.btn} ${css.agent}`}
            data-agent-state={q.phase}
            aria-label={label}
            aria-current={ag.focus === q.id ? "true" : undefined}
            style={{ height: rh }}
            onClick={() => ag.openSession(q.id, q.phase === "waiting")}
          >
            <span className={css.agentTile} aria-hidden="true" data-short={AGENTS[q.agent].short} style={{ width: side, height: side, background: `var(${AGENTS[q.agent].tone})` }} />
            <span className={css.agentMark} data-state-mark="" aria-hidden="true" style={{ bottom: Math.max(2, (rh - side) / 2 - 2) }} />
            {ag.focus === q.id && <span className={css.mark} data-focus-mark="" aria-hidden="true" />}
            <span className={css.tip} aria-hidden="true">{label}</span>
          </button>
        );
      })}
      {tiles.map((app) => {
        const w = wins.find((q) => q.app === app);
        const on = !!w && app === act;
        const state = !w ? "pinned" : w.min ? "minimized" : on ? "active" : "open";
        const label = `${APPS[app].name}${state === "open" ? "" : ` · ${state}`}`;
        const side = Math.min(on ? 32 : w ? 26 : 24, rh - 8);
        return (
          <button
            key={app}
            type="button"
            className={`${css.btn} ${css.run}`}
            data-state={state}
            data-spine-app={app}
            aria-label={label}
            style={{ height: rh, "--rh": `${rh}px` } as CSSProperties}
            onClick={() => launch(app)}
          >
            <svg width={side} height={side} viewBox="0 0 32 32" aria-hidden="true">
              <path d="M0 0H23L32 9V32H0Z" style={{ fill: `var(${APPS[app].color})` }} />
              <path d={APPS[app].glyph} fill="var(--on-mint)" />
            </svg>
            {w && <span className={css.mark} aria-hidden="true" />}
            <span className={css.tip} aria-hidden="true">{label}</span>
          </button>
        );
      })}
      <div className={css.fill} />
      <button type="button" className={`${css.btn} ${css.small}`} aria-label="Arrange windows" aria-pressed={panel === "arrange"} onClick={() => st().setPanel(panel === "arrange" ? null : "arrange")}>
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 3H13V21H2ZM15 3H22V11H15ZM15 13H22V21H15Z" fill="currentColor" /></svg>
        <span className={css.tip} aria-hidden="true">Arrange windows</span>
      </button>
      <button type="button" className={`${css.btn} ${css.small}`} aria-label="Settings" data-spine-app="settings" aria-current={act === "settings" && !layer ? "true" : undefined} onClick={() => launch("settings")}>
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5H12V3H17V5H22V8H17V10H12V8H2ZM2 16H6V14H11V16H22V19H11V21H6V19H2Z" fill="currentColor" /></svg>
        <span className={css.tip} aria-hidden="true">Settings</span>
      </button>
      <button type="button" className={`${css.btn} ${css.status}`} aria-label={`System status and quick settings: ${status} (simulated)`} aria-expanded={panel === "control"} onClick={() => st().setPanel(panel === "control" ? null : "control")}>
        {q.airplane
          ? <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true"><path d="M0 5H5L8 0H10L9 5H14V7H9L10 12H8L5 7H0Z" fill="currentColor" /></svg>
          : <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true"><path d={online(q) ? "M0 8H3V12H0ZM5 4H8V12H5ZM10 0H13V12H10Z" : "M0 8H3V12H0ZM5 10H8V12H5ZM10 10H13V12H10Z"} fill="currentColor" /></svg>}
        <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true">
          <path d="M0 0H19V12H0ZM2 2V10H17V2ZM20 4H22V8H20Z" fill="currentColor" fillRule="evenodd" />
          <path d="M3 3H14V9H3Z" fill="var(--mint)" />
        </svg>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d={q.muted ? "M0 4H3L6 1V11L3 8H0ZM7 4L8 3L12 8L11 9ZM11 3L12 4L8 9L7 8Z" : "M0 4H3L6 1V11L3 8H0ZM8 3H9.500V9H8ZM10.500 1H12V11H10.500Z"} fill="currentColor" /></svg>
        {q.focus && <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M0 0H8L12 4V12H0ZM3 5V7H9V5Z" fill="var(--mint)" fillRule="evenodd" /></svg>}
      </button>
      <button type="button" className={`${css.btn} ${css.clock}`} aria-label={`${hh} ${mm} ${day} ${badge} unread notifications. Friday 27 November, ${hh}:${mm} (simulated)`} onClick={() => st().setPanel(panel === "notify" ? null : "notify")}>
        <span className={css.time}><span>{hh}</span>{" "}<span className={css.mm}>{mm}</span></span>
        {" "}<span className={css.day}>{day}</span>{" "}
        {UNREAD > 0 && <span className={css.badge} data-testid="spine-badge">{badge}</span>}
      </button>
    </nav>
  );
}
