"use client";

import { useEffect, useRef } from "react";
import { quietNow, unread } from "../features/notify/engine";
import { useModes } from "../features/modes/store";
import { useNotify } from "../features/notify/store";
import { PRESET_NAME } from "../features/quick/engine";
import { online, useQuick, type QuickStore, type QuickView } from "../features/quick/store";
import { useSession } from "../features/session/store";
import { usePreferences } from "../store/preferences";
import { useShell } from "../store/shell";
import { Tile } from "../system/Tile";
import { QuickDetail } from "./QuickDetail";
import { usePanelFocus } from "./focus";
import css from "./Quick.module.css";

// Port of SysQuick.dc.html.
export type Status = { s: "on" | "off" | "connecting" | "error" | "unavailable"; on?: boolean; text: string };
type TileId = "wifi" | "airplane" | "bt" | "vpn" | "focus" | "power" | "night";

function focusText(q: QuickStore, quiet: { to: number; now: boolean }): string {
  const name = q.focusPreset === "custom" ? "Custom Focus" : PRESET_NAME[q.focusPreset];
  if (q.focus) return `${name}${q.focusMin && q.focusEnds ? ` · until ${q.focusEnds}` : " · until you exit"}`;
  return quiet.now ? `Quiet hours · until ${String(quiet.to).padStart(2, "0")}:00` : "Do Not Disturb is off";
}

/** One wording for each control, read by the tiles and by the flyout headers. State is always said in words. */
export function useStatuses() {
  const q = useQuick();
  const night = usePreferences((s) => s.night === "on");
  const rules = useNotify((s) => s.rules);
  const quiet = { to: rules.quiet.to, now: quietNow(rules, 14) };
  const A = q.airplane, w = q.link.wifi, v = q.link.vpn;
  const btErr = Object.values(q.link.bt ?? {}).includes("error");
  const flag = (on: boolean, text: string): Status => ({ s: on ? "on" : "off", text: on ? text : "Off" });
  const away: Status = { s: "unavailable", on: false, text: "Off in airplane mode" };
  const st: Record<TileId, Status> = {
    wifi: A ? away : !q.wifi ? { s: "off", text: "Off" } : w?.state === "connecting" ? { s: "connecting", text: `Connecting to ${w.name}…` } : w?.state === "error" ? { s: "error", on: true, text: `Could not join ${w.name}` } : { s: "on", text: q.network || "On · not connected" },
    airplane: flag(A, "On · radios off"),
    bt: A ? away : !q.bt ? { s: "off", text: "Off" } : q.link.btStarting ? { s: "connecting", text: "Starting…" } : btErr ? { s: "error", on: true, text: "A device did not connect" } : { s: "on", text: `${Object.keys(q.btConnected).length} connected` },
    vpn: !online(q) ? { s: "unavailable", on: false, text: "Needs a connection" } : v?.state === "connecting" ? { s: "connecting", text: "Connecting…" } : v?.state === "error" ? { s: "error", on: false, text: `Failed · ${v.name}` } : flag(q.vpn, q.vpnProfile),
    focus: { s: q.focus ? "on" : "off", text: focusText(q, quiet) },
    power: flag(q.power, "On"),
    night: flag(night, "On · warm colour"),
  };
  return { q, night, quiet, st };
}

export const isOn = (x: Status) => x.on ?? (x.s === "on" || x.s === "connecting");
export const settingsAt = (section: "appearance" | "devices") => {
  const sh = useShell.getState();
  sh.setPanel(null);
  useShell.setState({ settings: section });
  sh.open("settings");
};
export const toggleNight = () => usePreferences.getState().set({ night: usePreferences.getState().night === "on" ? "off" : "on" });

export function Quick() {
  const open = useShell((s) => s.panel === "control");
  return open ? <Panel /> : null;
}

function Panel() {
  const modeName = useModes((s) => s.list.find((x) => x.id === s.active)?.name ?? "None");
  const ref = useRef<HTMLDivElement>(null);
  const { q, st } = useStatuses();
  const me = useSession((s) => s.profile);
  const bright = usePreferences((s) => s.bright);
  const un = useNotify((s) => unread(s.list));
  const rules = useNotify((s) => s.rules);
  const close = () => useShell.getState().setPanel(null);
  usePanelFocus(ref, 'nav[aria-label=Spine] button[aria-label^="System status"]');
  // A flyout swaps the controls under the keyboard: focus goes back to the panel, never to the page.
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  });

  const tile = (id: TileId, name: string, span: number, view?: QuickView) => {
    const x = st[id];
    return (
      <div key={id} className={css.tile} data-s={x.s} data-cut={id === "focus" || undefined} style={{ gridColumn: `span ${span}` }}>
        <button type="button" role="switch" aria-checked={isOn(x)} aria-label={name} aria-describedby={`qs-${id}`} disabled={x.s === "unavailable"} className={css.flip} onClick={() => (id === "night" ? toggleNight() : q.toggle(id))}>
          <span className={css.name}>{name}</span>
          <span id={`qs-${id}`} className={css.state}>{x.text}</span>
        </button>
        {view && (
          <button type="button" className={css.chev} aria-label={`${name} details`} onClick={() => q.setView(view)}>
            <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><path d="M1 0H4L10 6L4 12H1L6 6Z" fill="currentColor" /></svg>
          </button>
        )}
      </div>
    );
  };
  const connected = online(q) || (q.bt && !q.airplane);

  return (
    <>
      <button type="button" className={css.backdrop} tabIndex={-1} aria-label="Close panel" onClick={close} />
      <div className={css.shadow}>
        <div ref={ref} role="dialog" aria-label="Quick settings" tabIndex={-1} className={css.panel}>
          <header className={css.head}>
            <Tile name={me.name} accent={me.accent} shape={me.shape} size={34} />
            <span className={css.who}>{me.name}</span>
            <button type="button" className={css.lock} title="Ctrl Alt L" onClick={() => { close(); useSession.getState().lock(); }}>Lock</button>
            <button type="button" className={css.btn} onClick={() => { close(); useSession.getState().signOut("login"); }}>Sign out</button>
          </header>
          {q.view !== "main" ? <QuickDetail /> : (
            <div className={css.body}>
              <div className={css.mode}>
                <div className={css.grow}>
                  <div className={css.name}>Mode · {modeName}</div>
                  <div className={css.sub}>{q.focus ? "Focus on" : "Focus off"} · {rules.previews ? "previews shown" : "previews hidden"} · {rules.sound ? "sound on" : "silent"}</div>
                </div>
                <button type="button" className={css.hi} onClick={() => useShell.getState().setLayer("modeswitch")}>Switch mode</button>
              </div>
              <div className={css.tiles}>
                {tile("wifi", "Wi-Fi", 4, "wifi")}
                {tile("airplane", "Airplane mode", 2)}
                {tile("bt", "Bluetooth", 3, "bt")}
                {tile("vpn", "VPN", 3, "vpn")}
                {tile("focus", "Focus", 6, "focus")}
                {tile("power", "Power saver", 3)}
                {tile("night", "Night light", 3)}
              </div>
              <div className={css.levels}>
                <span>Brightness</span>
                <input type="range" aria-label="Brightness" min={30} max={100} step={5} value={bright} onChange={(e) => usePreferences.getState().set({ bright: Number(e.target.value) })} />
                <button type="button" className={css.value} aria-label={`${bright}% · Display details`} onClick={() => q.setView("display")}>{bright}%</button>
                <span>Sound</span>
                <input type="range" aria-label="Volume" min={0} max={100} step={5} value={q.volume} onChange={(e) => q.set({ volume: Number(e.target.value) })} />
                <button type="button" className={css.value} aria-label={`${q.muted ? "Muted" : `${q.volume}%`} · Sound details`} onClick={() => q.setView("sound")}>{q.muted ? "Muted" : `${q.volume}%`}</button>
                <span />
                <button type="button" className={css.mute} aria-pressed={q.muted} onClick={() => q.toggle("muted")}>{q.muted ? "Unmute" : "Mute"}</button>
              </div>
              <button type="button" className={css.card} onClick={() => q.setView("power")}>
                <svg width="34" height="18" viewBox="0 0 34 18" aria-hidden="true"><path d="M0 0H30V18H0ZM2 2V16H28V2ZM31 6H34V12H31Z" fill="currentColor" fillRule="evenodd" /><path d="M4 4H25V14H4Z" fill="var(--mint)" /></svg>
                <span className={css.grow}><span className={css.strong}>Battery 82%</span><span className={css.sub}>{q.power ? "About 6 h 10 min with power saver · sample" : "About 4 h 40 min · sample"}</span></span>
                <span className={css.more}>Details</span>
              </button>
              <div className={css.card}>
                <div className={css.grow}>
                  <div className={css.name}>Device Bridge · Pixel 9</div>
                  <div className={css.sub} role="status">{q.clipSent ? "Clipboard sent just now (simulated)" : connected ? "Nearby · nothing is shared until you send it" : "Unavailable while offline"}</div>
                </div>
                <button type="button" className={css.btn} disabled={!connected} onClick={q.sendClip}>Send clipboard</button>
              </div>
              <div className={css.ends}>
                <button type="button" className={css.btn} onClick={() => { useNotify.getState().setView("list"); useShell.getState().setPanel("notify"); }}>{un ? `Notifications · ${un} new` : "Notifications"}</button>
                <button type="button" className={css.hi} onClick={() => settingsAt("appearance")}>All settings</button>
              </div>
            </div>
          )}
          <footer className={css.foot}>Simulated controls. Nothing here changes your computer’s hardware.</footer>
        </div>
      </div>
    </>
  );
}
