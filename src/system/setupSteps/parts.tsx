"use client";

import { usePreferences } from "../../store/preferences";
import css from "../Setup.module.css";

// One labelled group of exclusive choices: pressed state is the inverse fill plus a bar, never colour alone.
export function Seg<T extends string | number>({ label, value, options, pick, note }: { label: string; value: T; options: [T, string][]; pick: (v: T) => void; note?: string }) {
  return (
    <div className={css.group}>
      <div>{label}</div>
      <div role="group" aria-label={label} className={css.seg}>
        {options.map(([v, name]) => (
          <button key={String(v)} type="button" className={css.opt} aria-pressed={value === v} onClick={() => pick(v)}>{name}</button>
        ))}
      </div>
      {note && <div className={css.hint}>{note}</div>}
    </div>
  );
}

// Port of SysAccess: three switches that write the same preferences Settings does.
export function Access({ onClose }: { onClose: () => void }) {
  const p = usePreferences();
  const rows: [string, string, boolean, () => void][] = [
    ["Larger interface", "Scales text and controls to 125%", p.scale === 125, () => p.set({ scale: p.scale === 125 ? 100 : 125 })],
    ["Higher contrast", "Stronger secondary text and dividers", p.contrast === "on", () => p.set({ contrast: p.contrast === "on" ? "off" : "on" })],
    ["Reduce motion", "Turns off transitions and animation", p.motion === "off", () => p.set({ motion: p.motion === "off" ? "on" : "off" })],
  ];
  return (
    <div role="dialog" aria-label="Accessibility options" className={css.access} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <header><strong>Accessibility</strong><button type="button" className={css.small} onClick={onClose} autoFocus>Done</button></header>
      {rows.map(([name, desc, on, flip]) => (
        <button key={name} type="button" role="switch" aria-checked={on} className={css.sw} onClick={flip}>
          <span><b>{name}</b><small>{desc}</small></span>
          <span className={css.badge}>{on ? "On" : "Off"}</span>
        </button>
      ))}
    </div>
  );
}
