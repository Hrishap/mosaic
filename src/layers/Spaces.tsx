"use client";

import { useState, type CSSProperties } from "react";
import { APPS, perSoft } from "../shell/apps";
import { SPACE_IDS, SPACES, type SpaceId } from "../shell/fixtures";
import type { AppId, Win } from "../shell/types";
import { useShell, placeable } from "../store/shell";
import { Button } from "../ui/Button";
import { Layer } from "./Layer";
import css from "./Spaces.module.css";

// Source: design/source/LayerSpaces.dc.html. Agent-session rows arrive in Phase 5.
const HOLDS: Record<AppId, string> = {
  code: "pulse.ts · pulse.test.ts",
  web: "2 tabs: dashboard, API docs",
  term: "~/Projects/devpulse",
  files: "Folder view",
  notes: "One note",
  pdf: "pulse-v2-design.pdf",
  ledger: "Action History",
  settings: "System preferences",
  safe: "Isolated · temporary",
  store: "Applications · demo",
  memory: "Permitted sources · simulated",
  viewer: "File preview · simulated",
  modes: "Adaptive modes",
  git: "Sample changes",
  logs: "Sample output",
  hub: "Simulated agents",
  room: "Simulated agent rooms",
  agent: "Simulated agent sessions",
  project: "Session project · simulated",
  session: "Session overview · simulated",
  roomrev: "Room review · simulated",
  ...perSoft(() => "Simulated application"),
};

const visible = (wins: Win[]) => wins.filter((w) => !w.min).sort((a, b) => a.z - b.z);

// Each app's surface as its window draws it: the browser page and paper stay light, code and terminal keep their own.
const SURFACE: Partial<Record<AppId, { theme?: "light" | "dark"; fill: string }>> = {
  web: { theme: "light", fill: "--win" },
  notes: { theme: "light", fill: "--win" },
  pdf: { theme: "light", fill: "--win" },
  term: { theme: "dark", fill: "--spine" },
  code: { fill: "--code" },
};

// Stand-in lines of text for the large preview: widths and indents are fixed arithmetic, as in the source.
function Bars({ app, height }: { app: AppId; height: number }) {
  return Array.from({ length: Math.max(3, Math.floor((height - 36) / 15)) }, (_, i) => (
    <span key={i} className={css.bar} data-accent={i % 5 === 1 || undefined} style={{ width: `${28 + ((i * 37 + app.length * 11) % 60)}%`, marginLeft: app === "code" ? ((i * 3) % 4) * 10 : 0 }} />
  ));
}

// A scaled picture of a layout; the words beside it carry the meaning.
function Mini({ wins, width, titles }: { wins: Win[]; width: number; titles?: boolean }) {
  const k = width / 1372;
  const shown = visible(wins);
  return (
    <span className={css.mini} style={{ width, height: Math.round(900 * k) }} aria-hidden="true">
      {shown.map((w, i) => {
        const r = w.max ? { x: 0, y: 0, w: 1372, h: 900 } : w;
        return (
          <span key={w.app} className={css.win} data-front={i === shown.length - 1 || undefined} style={{ left: r.x * k, top: r.y * k, width: r.w * k, height: r.h * k, "--app": `var(${APPS[w.app].color})` } as CSSProperties}>
            <span className={css.tab}>{titles && APPS[w.app].name}</span>
            <span className={css.body} data-mini={w.app} data-theme={SURFACE[w.app]?.theme} style={{ background: `var(${SURFACE[w.app]?.fill ?? "--win"})` }}>
              {titles && <Bars app={w.app} height={r.h * k} />}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export function Spaces() {
  const current = useShell((s) => s.current);
  const sets = useShell((s) => s.sets);
  const snaps = useShell((s) => s.snaps);
  const [sel, setSel] = useState<{ space: SpaceId; idx: number } | null>(null);
  const st = useShell.getState;
  const id = sel?.space ?? current;
  const list = snaps[id];
  const idx = sel?.idx ?? 0;
  const snap = list[idx] ?? list[0];
  const { wins: ready, missing } = placeable(snap);
  const gap = missing.length;
  const items = [...visible(ready).reverse(), ...ready.filter((w) => w.min)];
  const close = () => st().setLayer(null);

  return (
    <Layer label="Spaces" onClose={close}>
      <div className={css.stage}>
        <h2 className={css.heading}>Spaces</h2>
        <Button size={32} className={`${css.close} ${css.quiet}`} onClick={close}>Close · Esc</Button>
        <p className={css.sim}>Simulated: saved layouts are kept for this session only.</p>

        <div role="group" aria-label="Spaces" className={css.spaces}>
          {SPACE_IDS.map((s) => (
            <button key={s} type="button" className={css.space} aria-pressed={s === id} data-space={s} style={{ "--space-c": `var(${SPACES[s].color})` } as CSSProperties} onClick={() => setSel({ space: s, idx: 0 })}>
              <Mini wins={sets[s]} width={226} />
              <span className={css.spaceMeta}>
                <span className={css.num}>{SPACES[s].num}</span> <span className={css.spaceName}>{SPACES[s].name}</span>{" "}
                {s === current && <span className={css.here}>You are here</span>}
              </span>
            </button>
          ))}
        </div>

        <div className={css.preview} data-space={id}>
          <Mini wins={ready} width={666} titles />
        </div>

        <div className={css.saved}>
          <div className={css.savedHead}>
            <h3>Saved layouts</h3>
            <Button size={32} className={css.quiet} onClick={() => { st().saveSnapshot(id); setSel({ space: id, idx: list.length }); }}>Save current state</Button>
          </div>
          <div role="group" aria-label="Saved layouts" className={css.snaps}>
            {list.map((n, i) => (
              <button key={i} type="button" className={css.snap} data-space={id} aria-pressed={n === snap} onClick={() => setSel({ space: id, idx: i })}>
                <Mini wins={n.wins} width={150} />
                <span className={css.snapName}>{n.name}</span>{" "}
                <span className={css.when}>{n.when}</span>
              </button>
            ))}
          </div>
        </div>

        <div className={css.side}>
          <div>
            <h3 className={css.title}>{SPACES[id].name} · {snap.name}</h3>
            <p className={css.muted}>{snap.when} · {ready.length} windows</p>
          </div>
          <ul aria-label="In this layout" className={css.items} tabIndex={0}>
            {items.map((w) => (
              <li key={w.app} className={css.item}>
                <span className={css.mark} style={{ background: `var(${APPS[w.app].color})` }} aria-hidden="true" />
                <span className={css.what}>
                  <span className={css.name}>{APPS[w.app].name}</span>
                  <span className={css.holds}>{HOLDS[w.app]}{w.min && " · minimized"}</span>
                </span>
                <span className={css.tag}>Available</span>
              </li>
            ))}
            {missing.map((m) => (
              <li key={m} className={css.item} data-missing="">
                <span className={css.mark} aria-hidden="true" />
                <span className={css.what}>
                  <span className={css.name}>{m}</span>
                  <span className={css.holds}>Cannot be restored right now</span>
                </span>
                <span className={css.tag}>Missing</span>
              </li>
            ))}
          </ul>
          {gap > 0 && (
            <p className={css.warn}>
              <strong>{gap === 1 ? "1 item is unavailable" : `${gap} items are unavailable`}</strong>
              <br />
              The rest will restore. Afterwards, reconnect or restart these, or install apps again from Software Center.
            </p>
          )}
          <div className={css.actions}>
            <Button size={46} variant="primary" onClick={() => st().restore(id, list.indexOf(snap))}>
              {gap ? `Restore ${ready.length} available windows` : "Restore this layout"}
            </Button>
            <Button className={css.quiet} onClick={() => (id === current ? close() : st().setSpace(id))}>
              {id === current ? "Keep working as is" : `Switch to ${SPACES[id].name} as it is`}
            </Button>
            <p className={css.note}>Restoring replaces this space’s window layout. It does not change files, and unsaved text inside apps is not captured.</p>
          </div>
        </div>
      </div>
    </Layer>
  );
}
