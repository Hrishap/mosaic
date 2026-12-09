"use client";

import { Preview } from "../apps/modes/Preview";
import { iconPath, tintOf } from "../features/modes/fixtures";
import { previewOf } from "../features/modes/preview";
import { appName, installed, useModes } from "../features/modes/store";
import { useShell } from "../store/shell";
import { Button } from "../ui/Button";
import { Layer } from "./Layer";
import css from "./ModeSwitch.module.css";

// Source: design/source/ModeSwitch.dc.html. Choosing a mode opens its review: nothing is applied here.
export function ModeSwitch() {
  const m = useModes();
  const close = () => useShell.getState().setLayer(null);
  const name = (id: string | null) => m.list.find((x) => x.id === id)?.name ?? "";
  const tag = (id: string) => (m.active === id ? "Active" : m.hinted?.mode === id ? "Suggested" : m.previous === id ? "Previous" : "");
  const unfinished = !!m.run && m.run.state !== "done";
  return (
    <Layer label="Switch mode" onClose={close}>
      <div className={css.box}>
        <div className={css.head}>
          <div className={css.grow}>
            <h2 className={css.h2}>Switch mode</h2>
            <p className={css.mu}>Active: {name(m.active) || "No mode"}. Choosing one shows a preview first. Simulated.</p>
          </div>
          <Button size={32} onClick={close}>Close</Button>
        </div>
        {m.hinted && <p className={css.hint}>Suggested · {name(m.hinted.mode)}: {m.hinted.title}</p>}
        {unfinished && <button type="button" className={css.pending} onClick={() => m.review(m.run!.id)}>A switch is unfinished. View it</button>}
        <div className={css.list}>
          {m.list.map((x) => {
            const t = tag(x.id), on = t === "Active";
            return (
              <button key={x.id} type="button" className={css.item} data-on={on} aria-label={`Preview ${x.name}${t ? `, ${t}` : ""}`} onClick={() => m.review(x.id)}>
                <svg width="22" height="22" viewBox="0 0 18 18" aria-hidden="true" className={css.icon}><path d={iconPath(x.icon)} fill={`var(${tintOf(x.id)})`} fillRule="evenodd" /></svg>
                <span className={css.grow}><span className={css.name}>{x.name}</span><span className={css.mu}>{x.desc}</span></span>
                <span className={css.tag} data-tag={t}>{t}</span>
                <span className={css.thumb} data-on={on}><Preview mini pv={previewOf(x, { has: installed, name: appName, layout: x.layout })} /></span>
              </button>
            );
          })}
        </div>
        <div className={css.foot}>
          {m.previous && name(m.previous) && <Button onClick={() => m.review(m.previous!, { source: m.memory[m.previous!] ? "memory" : "config" })}>Return to {name(m.previous)}</Button>}
          <span className={css.grow} />
          <Button variant="primary" onClick={() => useShell.getState().open("modes")}>Open Adaptive Modes</Button>
        </div>
      </div>
    </Layer>
  );
}
