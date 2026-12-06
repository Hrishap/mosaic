"use client";

import { FOLDERS, PREVIEW_NAME } from "../../features/session/fixtures";
import { PROTECTED } from "../../features/session/engine";
import { useSession } from "../../features/session/store";
import { usePreferences } from "../../store/preferences";
import css from "../Setup.module.css";
import { Seg } from "./parts";

const NOTE = { hidden: "Only a count appears while locked.", names: "Which app, not what it says.", full: "Anyone at the screen can read them." };

export function Perms() {
  const grant = useSession((s) => s.grant);
  const { ai, lockPreview, set } = usePreferences();
  const rules = [
    ["Change, move or delete files", "Preview first, then your approval", "Always asks"],
    ["Send data to a cloud service", ai === "cloud" ? "Shows what and where, each time" : "No cloud AI is selected", ai === "cloud" ? "Asks each time" : "Blocked"],
    ["Install software or change the system", "AI cannot approve this for itself", "System approval"],
  ];
  return (
    <div className={css.stack}>
      <div className={css.panel}>
        <div className={css.panelHead}><strong>Folders the Memory Engine may read</strong><span>{grant.length} selected</span></div>
        {FOLDERS.map(([path, desc]) => {
          const locked = path === PROTECTED;
          const on = grant.includes(path);
          return (
            <button key={path} type="button" role="checkbox" aria-checked={on} disabled={locked} className={css.check}
              onClick={() => useSession.getState().setGrant(on ? grant.filter((x) => x !== path) : [...grant, path])}>
              <span className={css.tick} aria-hidden="true">{locked ? "×" : on ? "✓" : ""}</span>
              <span><span className={css.path}>{path}</span><span className={css.sub}>{desc}{locked ? " · locked" : ""}</span></span>
            </button>
          );
        })}
      </div>
      <div className={css.panel}>
        <strong>Permission boundaries</strong>
        {rules.map(([name, desc, value]) => (
          <div key={name} className={css.rule}><span>{name}<span className={css.sub}>{desc}</span></span><b>{value}</b></div>
        ))}
        <div style={{ marginTop: 16 }}>
          <Seg label="Lock screen notifications" value={lockPreview} options={Object.entries(PREVIEW_NAME) as ["hidden" | "names" | "full", string][]} pick={(v) => set({ lockPreview: v })} note={NOTE[lockPreview]} />
        </div>
        <div className={css.hint} style={{ marginTop: 12 }}>You can change all of this later in Settings.</div>
      </div>
    </div>
  );
}
