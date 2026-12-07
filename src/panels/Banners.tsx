"use client";

import { isAsk } from "../features/notify/engine";
import { APPS } from "../features/notify/fixtures";
import { useNotify } from "../features/notify/store";
import { useShell } from "../store/shell";
import css from "./Banners.module.css";

// Brief cards at the top right, at most three. They never take focus: a banner is reached with Tab, or its note in the centre.
export function Banners() {
  const n = useNotify();
  const centre = useShell((s) => s.panel === "notify");
  const shown = centre ? [] : n.banners.map((id) => n.list.find((x) => x.id === id)).filter((x) => !!x);
  if (!shown.length) return null; // an empty region would be an empty landmark
  return (
    <div className={css.host} role="region" aria-label="Banners">
      {shown.map((x) => {
        const ask = isAsk(x), hide = !n.rules.previews, app = APPS[x.app];
        const bar = x.priority === "critical" || x.type === "error" ? "red" : ask || x.type === "warning" ? "amb" : x.type === "success" ? "mint" : "mu";
        const label = ask ? "Approval" : x.priority === "critical" ? "Critical" : "";
        return (
          <div key={x.id} role="status" className={css.banner}>
            <span className={css.bar} data-tone={bar} aria-hidden="true" />
            <div className={css.text}>
              <div className={css.meta}>
                <span className={css.grow}>{app.name}{label ? ` · ${label}` : ""}</span>
                <span>{n.rules.sound && n.rules.apps[x.app]?.sound !== false ? "chime (simulated)" : "silent"}</span>
              </div>
              <div className={css.title}>{hide ? `${app.name} notification` : x.title}</div>
              <div className={css.body}>{hide ? "Open to read." : x.body}</div>
              <div className={css.acts}>
                <button type="button" className={css.go} data-ask={ask || undefined} onClick={() => n.go(x.id)}>{x.action || "Open"}</button>
                <button type="button" className={css.hide} aria-label={`Hide banner: ${x.title}`} onClick={() => n.hideBanner(x.id)}>Hide</button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
