"use client";

import { useState } from "react";
import { useShell } from "../store/shell";
import { useSoftware } from "../features/software/store";
import { APPS } from "../shell/apps";
import { SPACES } from "../shell/fixtures";
import { focusWindow, launch } from "../shell/Spine";
import { Layer } from "./Layer";
import { launcherApps } from "./launcherApps";
import css from "./Launcher.module.css";

// Source: Desktop.dc.html launcher markup (~133) and `apps, noApps` (~2963). Only built apps are listed.
export function Launcher() {
  const current = useShell((s) => s.current);
  const wins = useShell((s) => s.sets[s.current]);
  const installed = useSoftware((s) => s.apps);
  const [query, setQuery] = useState("");
  const st = useShell.getState;
  const apps = launcherApps(wins, query, installed);
  // Without a query the first two tiles are large and the next two medium.
  const size = (i: number) => (query ? "s" : i < 2 ? "l" : i < 4 ? "m" : "s");
  const toStore = (patch: Parameters<ReturnType<typeof useSoftware.getState>["openStore"]>[0]) => {
    useSoftware.getState().openStore(patch);
    focusWindow("store");
  };

  return (
    <Layer label="Applications" onClose={() => st().setLayer(null)}>
      <div className={css.shadow}>
        <div className={css.panel}>
          <input className={css.field} type="text" aria-label="Find an application" placeholder="Open an application" autoComplete="off" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className={css.note}>In {SPACES[current].name} first, then everything installed</div>
          <div className={css.grid}>
            {apps.map(({ app, state }, i) => {
              const side = size(i) === "l" ? 56 : 36;
              return (
                <button
                  key={app}
                  type="button"
                  className={css.app}
                  data-size={size(i)}
                  data-here={state === "Running here" || undefined}
                  onClick={() => launch(app)} // opening closes the layer
                >
                  <svg width={side} height={side} viewBox="0 0 32 32" aria-hidden="true">
                    <path d="M0 0H23L32 9V32H0Z" style={{ fill: `var(${APPS[app].color})` }} />
                    <path d={APPS[app].glyph} fill="var(--on-mint)" />
                  </svg>
                  <span className={css.meta}>
                    <span className={css.name}>{APPS[app].name}</span>{" "}
                    <span className={css.state}>{state}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div role="status">{apps.length === 0 && <p className={css.empty}>No installed application matches. Press Esc to close.</p>}</div>
          {query.trim() && <button type="button" className={css.search} onClick={() => toStore({ q: query })}>Search Software Center for “{query}”</button>}
          <button type="button" className={css.store} onClick={() => toStore({ tab: "discover" })}>
            <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M4 4H15V15H4ZM4 17H15V28H4ZM17 4H28V15H22L17 10Z" fill="currentColor" />
              <path d="M17 21H21V17H24V21H28V24H24V28H21V24H17Z" fill="var(--mint)" />
            </svg>
            <span>
              <span className={css.storeName}>Software Center</span>{" "}
              <span className={css.storeHint}>Discover, install and manage applications</span>
            </span>
          </button>
        </div>
      </div>
    </Layer>
  );
}
