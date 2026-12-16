"use client";

import { useMemo } from "react";
import { Preview } from "../apps/modes/Preview";
import { plan as makePlan, type Item, type Plan } from "../features/modes/engine";
import { SPACES } from "../features/modes/fixtures";
import { previewOf } from "../features/modes/preview";
import { useAgents } from "../features/agents/store";
import { appName, fix, installed, readWorld, useModes, type Run } from "../features/modes/store";
import { useMemory } from "../features/memory/store";
import { useNotify } from "../features/notify/store";
import { useQuick } from "../features/quick/store";
import { useSoftware } from "../features/software/store";
import { openApp, topZ } from "../shell/engine";
import { useShell } from "../store/shell";
import type { Win } from "../shell/types";
import { Button } from "../ui/Button";
import { Layer } from "./Layer";
import css from "./ModeReview.module.css";

const KINDS: [Item["kind"], string, string][] = [["space", "Workspace", "Reversible"], ["open", "Apps opened", "Stays open after undo"], ["layout", "Windows repositioned", "Reversible"], ["setting", "Settings changed", "Reversible"]];
const count = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

// What the desktop would look like: opened apps added, then the layout applied. Nothing real is touched.
function after(p: Plan, wins: Win[]): Win[] {
  let out = wins.map((w) => ({ ...w }));
  for (const i of p.items) if (i.on && (i.key.startsWith("open:") || i.key.startsWith("doc:"))) out = openApp(out, (i.op as { v: never }).v);
  const lay = p.items.find((i) => i.on && i.key === "layout");
  if (!lay) return out;
  const op = lay.op as { wins: { app: string; x: number; y: number; w: number; h: number; z: number; min?: boolean }[]; keep?: string[] };
  const top = topZ(out);
  return out.map((w) => { const t = op.wins.find((q) => q.app === w.app); return t ? { ...w, x: t.x, y: t.y, w: t.w, h: t.h, z: top + t.z, min: !!t.min } : (op.keep ?? []).includes(w.app) ? w : { ...w, min: true }; });
}

function Seg({ label, items }: { label: string; items: { l: string; on: boolean; go(): void }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className={css.segs}>
      {items.map((o) => <button key={o.l} type="button" role="radio" aria-checked={o.on} className={css.seg} onClick={o.go}>{o.l}</button>)}
    </div>
  );
}

export function ModeReview() {
  const m = useModes();
  // Re-read when anything the plan depends on changes.
  useShell((s) => s.sets); useShell((s) => s.current); useQuick((s) => s.focus); useNotify((s) => s.rules); useSoftware((s) => s.apps); useMemory((s) => s.src);
  const ag = useAgents(); // the plan reads the default agent, who is ready and who is busy
  const { rev, run } = m;
  const p = useMemo(() => (rev && !run ? makePlan(useModes.getState(), readWorld(m.display, m.brk), rev.id, rev.source, rev.skip, rev.layout) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stores above are the inputs
    [rev, run, ag.def, ag.st, ag.sessions, m.list, m.display, m.brk, m.memory, m.coll, m.muted, m.silenced, m.hid, m.startedFocus, m.term, m.web]);
  const close = () => m.closeReview();
  if (run) return <Running run={run} onClose={close} />;
  if (!rev || !p) return null;
  const on = p.items.filter((i) => i.on);
  const n = on.length;
  const mem = m.memory[rev.id];
  const sh = useShell.getState();
  const pv = previewOf(p.mode, { has: installed, name: appName, wins: after(p, sh.sets[p.target]) });
  const from = m.list.find((x) => x.id === m.active)?.name ?? "No mode";
  return (
    <Layer label="Review mode changes" onClose={close}>
      <div className={css.box}>
        <div className={css.left} data-mode={p.mode.id}>
          <div className={css.head}>
            <h2 className={css.h2}>{p.mode.name} Mode <span className={css.sim}>Simulated</span></h2>
            <p role="status" className={css.count}>{count(n)} selected{p.items.length !== n ? ` of ${p.items.length}` : ""}</p>
            <p className={css.mu}>From {from}. Nothing changes until you apply. No app is closed and nothing unsaved is lost.</p>
            {mem && <Seg label="What to restore" items={[["config", "Configured setup"], ["memory", `As you left it · ${mem.when}`]].map(([v, l]) => ({ l, on: (p.fromMem ? "memory" : "config") === v, go: () => m.setSource(v as "config" | "memory") }))} />}
          </div>
          <div className={css.scroll}>
            {p.blocked.map((b) => (
              <div key={b.title} className={css.blocked}>
                <div className={css.grow}><div className={css.strong}>{b.title}</div><div className={css.mu}>{b.detail}</div></div>
                <Button size={32} onClick={() => fix(b.act, b.v, rev.id)}>{b.label}</Button>
              </div>
            ))}
            {KINDS.map(([k, label, undo]) => {
              const items = p.items.filter((i) => i.kind === k || (k === "open" && i.kind === "doc"));
              if (!items.length) return null;
              return (
                <section key={k}>
                  <div className={css.group}><h3 className={css.h3}>{label}</h3><span className={css.mono} data-stays={k === "open"}>{undo}</span></div>
                  {items.map((i) => (
                    <div key={i.key} className={css.row}>
                      <button type="button" role="checkbox" aria-checked={i.on} aria-label={i.title} className={css.check} onClick={() => m.toggle(i.key)}>
                        <span aria-hidden="true" className={css.box2} data-on={i.on}>{i.on ? "✓" : ""}</span>
                        <span className={css.what}><span className={css.title} data-on={i.on}>{i.title}</span><span className={css.detail}>{i.detail}</span></span>
                      </button>
                      <span className={css.word}>{i.on ? "Apply" : "Skip"}</span>
                      <Button size={32} aria-label={`Edit setting: ${i.title}`} onClick={() => fix("edit", { id: rev.id, step: i.step - 1 }, rev.id)}>Edit</Button>
                    </div>
                  ))}
                </section>
              );
            })}
            {!p.items.length && <p className={css.empty}>Your desktop already matches this mode. Applying only marks it active.</p>}
            {p.already.length > 0 && <p className={css.empty}>Already open and left alone: {p.already.join(", ")}.</p>}
            <p className={css.empty}>Not restored automatically: text you type, files apps write, and running processes.</p>
          </div>
          <div className={css.foot}>
            <Button variant="primary" onClick={() => m.apply()}>{n ? `Apply ${count(n)}` : "Mark active without changes"}</Button>
            <Button onClick={close}>Cancel</Button>
            <span className={css.grow} />
            <Button onClick={() => m.skipAll(n > 0)}>{n > 0 ? "Skip all" : "Select all"}</Button>
            <Button onClick={() => fix("edit", { id: rev.id, step: 0 }, rev.id)}>Edit this mode</Button>
          </div>
        </div>
        <div className={css.right}>
          <h3 className={css.h3}>After applying · {SPACES[p.target]?.name ?? p.target} workspace</h3>
          <div className={css.stage}><Preview pv={pv} /></div>
          {!p.fromMem && p.mode.layouts.concat(p.mode.saved.map((x) => x.id)).length > 0 && (
            <Seg label="Layout" items={[...new Set([p.mode.layout, ...p.mode.layouts, ...p.mode.saved.map((x) => x.id)])].filter(Boolean).map((id) => ({ l: p.mode.saved.find((x) => x.id === id)?.name ?? id, on: id === (rev.layout || p.mode.layout), go: () => m.pickLayout(id) }))} />
          )}
          {p.notes.map((x) => (
            <div key={x.title} className={css.note} data-tone={x.tone}>
              <div className={css.grow}><div className={css.strong}>{x.title}</div><div className={css.mu}>{x.detail}</div></div>
              {x.label && <Button size={32} onClick={() => fix(x.act, x.v, rev.id)}>{x.label}</Button>}
            </div>
          ))}
        </div>
      </div>
    </Layer>
  );
}

function Running({ run, onClose }: { run: Run; onClose(): void }) {
  const m = useModes();
  const mode = m.list.find((x) => x.id === run.id);
  const done = run.state === "done", stopped = run.state === "interrupted", n = run.items.length;
  const wins = useShell((s) => s.sets[s.current]);
  if (!mode) return null;
  const pv = previewOf(mode, { has: installed, name: appName, wins });
  return (
    <Layer label="Review mode changes" onClose={onClose}>
      <div className={css.box}>
        <div className={css.left} data-mode={mode.id}>
          <div className={css.head}>
            <h2 className={css.h2}>{done ? `${mode.name} Mode is on` : stopped ? "Switch interrupted" : `Switching to ${mode.name}`} <span className={css.sim}>Simulated</span></h2>
            <p role="status" className={css.count}>{done ? (n ? `${count(n)} applied` : "Marked active. Nothing else changed.") : `${run.at} of ${n} applied${stopped ? ". The rest have not happened." : ""}`}</p>
            <div className={css.bar}><div className={css.fill} data-stopped={stopped} style={{ width: `${n ? Math.round((100 * run.at) / n) : 100}%` }} /></div>
          </div>
          <div className={css.scroll}>
            {run.items.map((x, i) => {
              const d = i < run.at, now = i === run.at && run.state === "running";
              return (
                <div key={x.key} className={css.step}>
                  <span aria-hidden="true" className={css.box2} data-on={d} data-now={now}>{d ? "✓" : ""}</span>
                  <span className={css.grow}>{x.title}</span>
                  <span className={css.mono}>{d ? "applied" : now ? "applying" : "not yet"}</span>
                </div>
              );
            })}
            {run.skipped.length > 0 && <p className={css.empty}>Skipped by you: {run.skipped.join("; ")}.</p>}
            {run.blocked.length > 0 && <p className={css.cannot}>Could not be offered: {run.blocked.join("; ")}.</p>}
          </div>
          <div className={css.foot}>
            {run.state === "running" && <Button onClick={() => m.stop()}>Stop here</Button>}
            {stopped && <><Button variant="primary" onClick={() => m.resume()}>Finish remaining</Button><Button onClick={() => m.abandon(true)}>Undo applied changes</Button><Button onClick={() => m.abandon(false)}>Keep as it is</Button></>}
            {done && <><Button variant="primary" onClick={onClose}>Done</Button>{m.undoable && <Button onClick={() => m.undo()}>Undo switch</Button>}</>}
          </div>
        </div>
        <div className={css.right}>
          <h3 className={css.h3}>Your desktop now</h3>
          <div className={css.stage}><Preview pv={pv} /></div>
        </div>
      </div>
    </Layer>
  );
}
