"use client";

import { APP_KEYS } from "../features/notify/engine";
import { APPS } from "../features/notify/fixtures";
import { useModes } from "../features/modes/store";
import { useNotify } from "../features/notify/store";
import { DEVICES, DURATIONS, NETWORKS, PRESET_NAME, VPNS, type DeviceId, type Preset } from "../features/quick/engine";
import { online } from "../features/quick/store";
import { usePreferences } from "../store/preferences";
import { useShell } from "../store/shell";
import { Rows, type GroupDef, type RowDef } from "./Rows";
import { isOn, settingsAt, toggleNight, useStatuses, type Status } from "./Quick";
import css from "./Quick.module.css";

const TITLES = { wifi: "Wi-Fi", bt: "Bluetooth", vpn: "VPN", sound: "Sound", display: "Display", power: "Power", focus: "Focus" } as const;
const PRESET_SUB: Record<Preset, string> = { deep: "90 min · only important system alerts", meeting: "60 min · Calendar allowed", study: "50 min · Calendar allowed", custom: "Your duration and allowed apps" };

// Port of SysQuickDetail.dc.html.
export function QuickDetail() {
  const allowBy = useModes((s) => (s.allowBy && s.allowBy === s.list.find((x) => x.id === s.active)?.name ? s.allowBy : ""));
  const { q, night, quiet, st } = useStatuses();
  const prefs = usePreferences();
  const rules = useNotify((s) => s.rules);
  const view = q.view as keyof typeof TITLES;
  const up = online(q);
  const output = q.output === "Studio headphones" && !(q.bt && q.btConnected.headset) ? "Built-in speakers" : q.output;

  const sw = (name: string, id: "wifi" | "bt" | "vpn" | "focus" | "power"): RowDef => {
    const x = st[id];
    return { name, sub: x.text, strong: true, on: isOn(x), disabled: x.s === "unavailable", tone: x.s === "error" ? "amb" : undefined, flip: () => q.toggle(id) };
  };
  const pick = (name: string, cur: string, list: [string, string][], k: "output" | "input"): GroupDef => ({
    name,
    rows: list.map(([v, sub]) => ({ name: v, sub, buttons: [{ label: cur === v ? "In use" : "Use", aria: `${cur === v ? "In use:" : "Use"} ${v}`, primary: cur === v, go: () => q.set({ [k]: v }) }] })),
  });
  const settings = (label: string, section: "appearance" | "devices"): GroupDef => ({ name: "Settings", rows: [{ name: label, buttons: [{ label: "Open", aria: `Open ${label.toLowerCase()}`, go: () => settingsAt(section) }] }] });
  const rulesPanel = () => { useNotify.getState().setView("prefs", "focus"); useShell.getState().setPanel("notify"); };

  let groups: GroupDef[];
  if (view === "wifi") {
    const w = q.link.wifi;
    groups = [
      { name: "Connection", rows: [sw("Wi-Fi radio", "wifi"), ...(up ? [{ name: q.network, sub: "Connected · sample signal and address 192.0.2.24", tone: "ok" as const, buttons: [{ label: "Disconnect", go: q.disconnect }] }] : [])] },
      { name: "Networks · sample", rows: q.wifi && !q.airplane ? NETWORKS.filter(([n]) => !up || n !== q.network).map(([name, sub]): RowDef => {
        const busy = w?.state === "connecting" && w.name === name, bad = w?.state === "error" && w.name === name;
        return { name, sub: busy ? "Connecting…" : bad ? "Could not join" : sub, tone: bad ? "amb" : undefined, buttons: [{ label: busy ? "Connecting" : bad ? "Retry" : "Connect", aria: `${bad ? "Retry" : "Connect to"} ${name}`, disabled: w?.state === "connecting", go: () => q.join(name) }] };
      }) : [{ name: "No networks listed", sub: q.airplane ? "Airplane mode is on" : "Turn Wi-Fi on to scan" }] },
      settings("Network settings", "devices"),
    ];
  } else if (view === "bt") {
    const on = q.bt && !q.airplane;
    const ids = (Object.keys(DEVICES) as DeviceId[]).filter((d) => d !== "speaker" || q.btAdded);
    groups = [
      { name: "Adapter", rows: [sw("Bluetooth radio", "bt")] },
      { name: "Paired devices · sample", rows: on ? ids.map((d): RowDef => {
        const [name, kind] = DEVICES[d], c = !!q.btConnected[d], x = q.link.bt?.[d];
        return { name, sub: x === "connecting" ? "Connecting…" : x === "error" ? "Could not connect. Check that it is on and nearby." : `${c ? "Connected" : "Not connected"} · ${kind}`, tone: x === "error" ? "amb" : c ? "ok" : undefined, buttons: [{ label: x === "connecting" ? "Connecting" : c ? "Disconnect" : x === "error" ? "Retry" : "Connect", aria: `${c ? "Disconnect" : "Connect"} ${name}`, disabled: x === "connecting", go: () => (c ? q.btOff(d) : q.btOn(d)) }] };
      }) : [{ name: "Devices unavailable", sub: q.airplane ? "Airplane mode is on" : "Turn Bluetooth on to connect" }] },
      { name: "Add", rows: [{ name: "Add a device", sub: q.link.scan ? "Searching… (simulated)" : q.btAdded ? "Desk speaker was added" : "Searches for nearby devices (simulated)", buttons: [{ label: q.link.scan ? "Searching" : "Add device", disabled: !on || !!q.link.scan || q.btAdded, go: q.btAdd }] }] },
    ];
  } else if (view === "vpn") {
    const v = q.link.vpn;
    groups = [
      { name: "Connection", rows: [sw("VPN tunnel", "vpn")] },
      { name: "Profiles · sample", rows: VPNS.map(([name, sub]): RowDef => {
        const cur = q.vpnProfile === name, live = cur && q.vpn && up, bad = cur && v?.state === "error";
        return { name, sub: cur && v?.state === "connecting" ? "Connecting…" : bad ? "Failed" : live ? "Connected" : sub, tone: bad ? "amb" : live ? "ok" : undefined, buttons: [{ label: live ? "Disconnect" : "Connect", aria: `${live ? "Disconnect" : "Connect"} ${name}`, disabled: !up || v?.state === "connecting", go: () => (live ? q.toggle("vpn") : q.vpnJoin(name)) }] };
      }) },
      settings("Network settings", "devices"),
    ];
  } else if (view === "sound") {
    groups = [
      { name: "Output volume", rows: [{ name: "Volume", sub: q.muted ? "Muted" : `${q.volume}%`, slider: { value: q.volume, set: (volume) => q.set({ volume }) } }, { name: "Mute", on: q.muted, flip: () => q.toggle("muted") }] },
      pick("Output device · sample", output, [["Built-in speakers", ""], ...(q.bt && !q.airplane && q.btConnected.headset ? [["Studio headphones", "Bluetooth"] as [string, string]] : []), ["HDMI monitor", "External display"]], "output"),
      pick("Input device · sample", q.input, [["Built-in microphone", ""], ["USB microphone", ""]], "input"),
      settings("Sound settings", "devices"),
    ];
  } else if (view === "display") {
    groups = [
      { name: "Built-in panel", rows: [
        { name: "Brightness", sub: `${prefs.bright}%`, slider: { value: prefs.bright, min: 30, set: (bright) => prefs.set({ bright }) } },
        { name: "Night light", sub: night ? "Warm colour on" : "Off", on: night, flip: toggleNight },
        { name: "Scaling", sub: "Window contents and sign-in screens", options: ([90, 100, 110, 125] as const).map((v) => ({ name: `${v}%`, on: prefs.scale === v, go: () => prefs.set({ scale: v }) })) },
      ] },
      { name: "Connected monitors · sample", rows: [{ name: "1 · Built-in", sub: "1920 × 1200 · primary" }, { name: "2 · Studio monitor", sub: "2560 × 1440 · to the right" }, { name: "External brightness", sub: "Unavailable: this monitor reports no control", disabled: true, slider: { value: 100, set: () => {} } }] },
      settings("Display settings", "appearance"),
    ];
  } else if (view === "power") {
    groups = [
      { name: "Battery · sample", rows: [{ name: "82% charged", sub: q.power ? "About 6 h 10 min left" : "About 4 h 40 min left" }, { name: "Health", sub: "Good · 91% of original capacity (sample; real hardware may not report this)" }, { name: "Charge cycles", sub: "Not reported" }] },
      { name: "Saving", rows: [sw("Power saver", "power")] },
      settings("Power settings", "devices"),
    ];
  } else {
    const allowed = APP_KEYS.filter((a) => rules.allow[a]).map((a) => APPS[a].name);
    groups = [
      { name: "Do Not Disturb", rows: [sw("Do Not Disturb", "focus"), ...(q.focus ? [{ name: st.focus.text, sub: "Banners held. Approvals, errors and critical alerts still show.", tone: "ok" as const, buttons: [{ label: "Exit Focus", primary: true, go: () => q.endFocus(false) }, { label: "Finish timer (demo)", disabled: !q.focusMin, go: () => q.endFocus(true) }] }] : [])] },
      { name: "Preset", rows: (Object.keys(PRESET_NAME) as Preset[]).map((k) => {
        const cur = q.focusPreset === k, name = PRESET_NAME[k];
        const label = cur ? (q.focus ? "Running" : "Selected") : "Select", go = q.focus && cur ? "Restart" : "Start";
        return { name, sub: PRESET_SUB[k], buttons: [{ label, aria: `${label} preset ${name}`, primary: cur, go: () => q.preset(k) }, { label: go, aria: `${go} ${name}`, go: () => q.startFocus(k) }] };
      }) },
      { name: "Duration", rows: [{ name: "Length", sub: q.focusMin ? `${q.focusMin} minutes` : "Until you turn it off", options: DURATIONS.map((v) => ({ name: v ? `${v} m` : "No end", on: q.focusMin === v, go: () => q.duration(v) })) }] },
      { name: "What gets through", rows: [
        { name: allowed.length ? allowed.join(", ") : "No applications", sub: (rules.important ? "Plus important system alerts" : "Important system alerts are held too") + (allowBy ? ` · set by ${allowBy} mode` : ""), buttons: [{ label: "Change", aria: "Change allowed notifications", go: rulesPanel }] },
        { name: "Quiet hours", sub: rules.quiet.on ? `${rules.quiet.from}:00 to ${rules.quiet.to}:00${quiet.now ? " · active now" : ""}` : "Off", buttons: [{ label: "Focus settings", go: rulesPanel }] },
        { name: "Developer mode profile", sub: "See what it would change before using it", buttons: [{ label: "Review profile", go: () => { useShell.getState().setPanel(null); useNotify.setState({ offer: "Developer" }); } }] },
      ] },
    ];
  }

  const x: Status = view === "sound" || view === "display" ? { s: "on", text: "" } : st[view];
  const status = view === "display" ? "Two displays" : view === "sound" ? (q.muted ? "Muted" : output) : view === "power" ? `Power saver ${q.power ? "on" : "off"}` : x.text;
  const failed = view === "wifi" ? q.link.wifi : view === "vpn" ? q.link.vpn : null;

  return (
    <div className={css.detail}>
      <div className={css.dhead}>
        <button type="button" className={css.back} aria-label="Back to quick settings" onClick={() => q.setView("main")}>
          <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><path d="M9 0H6L0 6L6 12H9L4 6Z" fill="currentColor" /></svg>
        </button>
        <span className={css.grow}>
          <span className={css.title}>{TITLES[view]}</span>
          <span role="status" className={css.status} data-bad={x.s === "error" || undefined}>{status} · simulated</span>
        </span>
      </div>
      {failed?.state === "error" && <p role="alert" className={css.alert}>{failed.msg}</p>}
      <div className={css.rows}><Rows groups={groups} /></div>
    </div>
  );
}
