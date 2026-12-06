"use client";

import { APP_KEYS } from "../features/notify/engine";
import { APPS } from "../features/notify/fixtures";
import { SAMPLE_KINDS, sendSample } from "../features/notify/samples";
import { useNotify } from "../features/notify/store";
import { usePreferences } from "../store/preferences";
import { useShell } from "../store/shell";
import { Rows, type GroupDef } from "./Rows";
import css from "./Notifications.module.css";

const hh = (n: number) => `${String(n).padStart(2, "0")}:00`;

// Port of SysNotePrefs.dc.html.
export function NotePrefs() {
  const n = useNotify();
  const lock = usePreferences((s) => s.lockPreview);
  const r = n.rules, tab = n.tab;
  const sw = (name: string, sub: string, k: "on" | "banners" | "sound" | "previews", extra: object = {}) => ({ name, sub, on: r[k], flip: () => n.setRule({ [k]: !r[k] }), ...extra });
  let groups: GroupDef[];
  if (tab === "general") {
    groups = [
      { name: "Delivery", rows: [
        sw("Notifications", r.on ? "Collected and shown" : "Off: nothing new is collected", "on", { label: "Allow notifications", strong: true }),
        sw("Banners", "Brief card at the top right", "banners", { disabled: !r.on }),
        sw("Sound", "Simulated: a banner says when it would chime", "sound", { disabled: !r.on }),
        sw("Show previews", "Off hides message text in banners and in this list until opened", "previews"),
        { name: "Banners stay", sub: "Approvals and critical alerts always stay", options: [["temp", "7 seconds"], ["until", "Until dismissed"]].map(([v, l]) => ({ name: l, on: r.keep === v, go: () => n.setRule({ keep: v as "temp" | "until" }) })) },
        { name: "Group notifications", sub: "How the list is arranged", options: [["app", "By app"], ["priority", "By priority"], ["time", "Newest"]].map(([v, l]) => ({ name: l, on: r.group === v, go: () => n.setRule({ group: v as "app" | "priority" | "time" }) })) },
      ] },
      { name: "Lock screen", rows: [
        { name: "Visibility", sub: lock === "hidden" ? "Nothing about notifications is shown" : lock === "full" ? "App names and message previews" : "Only which apps have something", options: [["hidden", "Hide all"], ["names", "App names"], ["full", "Previews"]].map(([v, l]) => ({ name: l, on: lock === v, go: () => usePreferences.getState().set({ lockPreview: v as "hidden" | "names" | "full" }) })) },
        { name: "Agent approvals", sub: "Always require unlocking. They cannot be allowed or denied from the lock screen." },
      ] },
      { name: "Try it · demo", rows: [{ name: "Send a sample", sub: "Follows your settings and Focus", buttons: SAMPLE_KINDS.map(([k, label]) => ({ label, aria: `Send sample: ${label}`, go: () => sendSample(k, () => document.dispatchEvent(new CustomEvent("mosaic:device-dropped"))) })) }] },
    ];
  } else if (tab === "apps") {
    groups = APP_KEYS.map((id) => {
      const a = { on: true, banner: true, sound: true, lock: true, ...r.apps[id] }, name = APPS[id].name;
      const row = (label: string, k: "on" | "banner" | "sound" | "lock", sub: string, off: boolean) => ({ name: label, sub, label: `${label} for ${name}`, on: a[k], disabled: off, flip: () => n.setApp(id, { [k]: !a[k] }) });
      return { name, rows: [row("Allow", "on", "", !r.on), row("Banners", "banner", "", !r.on || !a.on || !r.banners), row("Sound", "sound", "", !r.on || !a.on || !r.sound), row("Show on lock screen", "lock", lock === "hidden" ? "All are hidden on the lock screen" : "", !a.on || lock === "hidden")] };
    });
  } else {
    const q = r.quiet;
    const hours = (name: string, k: "from" | "to") => ({ name, sub: hh(q[k]), buttons: [{ label: "−1 h", aria: `${name} earlier`, go: () => n.setRule({ quiet: { ...q, [k]: (q[k] + 23) % 24 } }) }, { label: "+1 h", aria: `${name} later`, go: () => n.setRule({ quiet: { ...q, [k]: (q[k] + 1) % 24 } }) }] });
    const now = r.quiet.on && (q.from < q.to ? 14 >= q.from && 14 < q.to : 14 >= q.from || 14 < q.to);
    groups = [
      { name: "Quiet hours", rows: [{ name: "Scheduled quiet hours", sub: q.on ? (now ? "Active now (demo time 14:20)" : "Not active at 14:20") : "Off", on: q.on, flip: () => n.setRule({ quiet: { ...q, on: !q.on } }) }, hours("Starts", "from"), hours("Ends", "to")] },
      { name: "Allowed during Focus and quiet hours", rows: [
        { name: "Important system notifications", sub: "Critical and important alerts from System", on: r.important, flip: () => n.setRule({ important: !r.important }) },
        ...APP_KEYS.map((id) => ({ name: APPS[id].name, label: `Allow ${APPS[id].name} during Focus`, on: !!r.allow[id], flip: () => n.setRule({ allow: { ...r.allow, [id]: !r.allow[id] } }) })),
      ] },
      { name: "Session", rows: [{ name: n.focus ? "Focus is on" : "Focus is off", sub: "Presets and duration are in Quick Settings", buttons: [{ label: "Open Focus", primary: true, go: () => { useShell.getState().setPanel("control"); document.dispatchEvent(new CustomEvent("mosaic:quick-view", { detail: "focus" })); } }] }] },
    ];
  }
  return (
    <div className={css.prefs}>
      <div role="group" aria-label="Settings sections" className={css.tabs}>
        {([["general", "General"], ["apps", "Applications"], ["focus", "Focus rules"]] as const).map(([id, name]) => (
          <button key={id} type="button" className={css.tab} aria-pressed={tab === id} onClick={() => n.setView("prefs", id)}>{name}</button>
        ))}
      </div>
      <Rows groups={groups} />
    </div>
  );
}
