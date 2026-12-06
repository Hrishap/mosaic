"use client";

import type { Step } from "../../features/session/engine";
import { AI_NAME, KEY_NAME, PREVIEW_NAME, PROVIDER_NAME, WALL_NAME } from "../../features/session/fixtures";
import { useSession } from "../../features/session/store";
import { usePreferences } from "../../store/preferences";
import css from "../Setup.module.css";

export function Review({ complete }: { complete: boolean }) {
  const { profile: u, grant, provider, aiSkipped } = useSession();
  const p = usePreferences();
  const pin = u.method === "pin";
  const rows: [Step, string, string[]][] = [
    ["profile", "Profile", [u.name || "No name yet", `${u.username ? `/home/${u.username}` : "No username"} · ${pin ? "PIN" : "password"}${u.secretSet ? " chosen, not stored" : " not set"}`]],
    ["look", "Appearance", [
      `${p.theme === "dark" ? "Dark" : "Light"} · wallpaper ${WALL_NAME[p.wallpaper]} · scale ${p.scale}%`,
      `${p.motion === "on" ? "Full motion" : "Reduced motion"}${p.contrast === "on" ? " · higher contrast" : ""} · ${KEY_NAME[p.keyboard]}`,
      `${p.night === "on" ? "Night light" : "Neutral colour"} · brightness ${p.bright}%`]],
    ["ai", "AI", [aiSkipped ? "Skipped. AI stays off until you set it up." : AI_NAME[p.ai], p.ai !== "off" ? `Preferred: ${(provider && PROVIDER_NAME[provider]) || "none chosen"} · not connected` : "Coding agents: connect later in Agent Hub"]],
    ["perms", "Folders", grant.length ? grant : ["None. Search covers application names and workspaces only."]],
    ["perms", "Permissions", [`File changes always ask · cloud sharing ${p.ai === "cloud" ? "asks each time" : "blocked"}`, `Lock screen notifications: ${PREVIEW_NAME[p.lockPreview].toLowerCase()}`]],
  ];
  return (
    <>
      <div>
        {rows.map(([to, name, lines]) => (
          <div key={name} className={css.sum}>
            <strong>{name}</strong>
            <span>{lines.map((l) => <span key={l}>{l}</span>)}</span>
            <button type="button" className={css.small} aria-label={`Edit ${name.toLowerCase()}`} onClick={() => { useSession.getState().setEditing(true); useSession.getState().go(to); }}>Edit</button>
          </div>
        ))}
      </div>
      {!complete && <div role="alert" className={css.note} style={{ marginTop: 16 }}>Your profile is incomplete. Edit the profile before finishing.</div>}
    </>
  );
}
