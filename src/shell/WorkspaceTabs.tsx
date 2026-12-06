"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import { DEFAULT_PREFS } from "../features/preferences/engine";
import { Tab, TabList } from "../ui";
import { usePreferences } from "../store/preferences";
import { useProject } from "../store/project";
import { useShell } from "../store/shell";
import { SPACE_IDS, SPACES, spaceCopy, type SpaceId } from "./fixtures";
import css from "./WorkspaceTabs.module.css";

export const WORKSPACE_PANEL_ID = "workspace-panel";
export const workspaceTabId = (id: SpaceId) => `workspace-tab-${id}`;

// Source: Desktop.dc.html thumbs (~2969).
const THUMBS: Record<SpaceId, [string, string]> = {
  dev: ["M0 5H30V34H0Z", "M32 0H52V18H32ZM32 20H52V34H32Z"],
  study: ["M0 0H22V34H0Z", "M24 0H52V20H24ZM30 22H52V34H30Z"],
  reel: ["M0 0H34V24H0Z", "M36 8H52V34H36ZM0 26H34V34H0Z"],
};

export function WorkspaceTabs() {
  const current = useShell((s) => s.current);
  const sets = useShell((s) => s.sets);
  const setSpace = useShell((s) => s.setSpace);
  const sp = SPACES[current];
  const { fixed, ran } = useProject();
  // Server snapshot is the default so hydration matches; the stored value lands after.
  const off = useSyncExternalStore(usePreferences.subscribe, () => usePreferences.getState().ai, () => DEFAULT_PREFS.ai) === "off";
  const { sub, hint: spaceHint } = spaceCopy(current, fixed, ran);
  const hint = off ? "AI is off · search still works" : spaceHint;
  return (
    <div className={css.host}>
      <div className={css.head}>
        <div className={css.num} aria-hidden="true">{sp.num}</div>
        <div>
          <div className={css.name} data-testid="workspace-name">{sp.name}</div>
          <div className={css.sub}>{sub}</div>
        </div>
      </div>
      <TabList label="Workspaces" className={css.tabs}>
        {SPACE_IDS.map((id) => {
          const s = SPACES[id];
          const open = sets[id].length;
          return (
            <Tab
              key={id}
              id={workspaceTabId(id)}
              controls={WORKSPACE_PANEL_ID}
              active={id === current}
              onSelect={() => setSpace(id)}
              className={css.card}
              style={{ "--card-c": `var(${s.color})` } as CSSProperties}
              label={
                <>
                  <svg width="52" height="34" viewBox="0 0 52 34" aria-hidden="true">
                    <path d={THUMBS[id][0]} style={{ fill: `var(${s.color})` }} />
                    <path d={THUMBS[id][1]} fill="var(--mu)" opacity=".55" />
                  </svg>
                  <span className={css.meta}>
                    <span className={css.cname}>{s.name}</span>
                    <span className={css.count}>{s.num} · {open} open</span>
                  </span>
                </>
              }
            />
          );
        })}
      </TabList>
      <button
        type="button"
        className={css.hint}
        aria-haspopup="dialog"
        onClick={() => useShell.getState().setLayer("command")}
      >
        <span className={css.hbar} aria-hidden="true" />
        <span className={css.meta}>
          <span className={css.cname}>{hint}</span>
          <span className={css.ask}>Ask MOSAIC</span>
        </span>
      </button>
    </div>
  );
}
