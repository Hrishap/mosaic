"use client";

import css from "./Rows.module.css";

type Btn = { label: string; aria?: string; go(): void; primary?: boolean; disabled?: boolean };
export type RowDef = {
  name: string; sub?: string; tone?: "amb" | "err" | "ok"; strong?: boolean; disabled?: boolean; label?: string;
  on?: boolean; flip?: () => void;
  options?: { name: string; on: boolean; go(): void }[];
  buttons?: Btn[];
  slider?: { value: number; min?: number; set(v: number): void };
};
export type GroupDef = { name: string; rows: RowDef[] };

// Port of SysRows.dc.html: one row is a switch, a choice, a set of buttons or a slider.
export function Rows({ groups }: { groups: GroupDef[] }) {
  return (
    <div className={css.rows}>
      {groups.map((g) => (
        <section key={g.name} aria-label={g.name}>
          <div className={css.group}>{g.name}</div>
          {g.rows.map((r) => (
            <div key={r.name} className={css.row} data-slider={r.slider ? "" : undefined} data-off={r.disabled || undefined}>
              <div className={css.text}>
                <div className={r.strong ? css.strong : undefined}>{r.name}</div>
                {r.sub && <div className={css.sub} data-tone={r.tone}>{r.sub}</div>}
              </div>
              {r.flip && (
                <span className={css.switchWrap}>
                  <span className={css.state} aria-hidden="true">{r.on ? "On" : "Off"}</span>
                  <button type="button" role="switch" aria-checked={!!r.on} aria-label={r.label ?? r.name} disabled={r.disabled} className={css.track} data-on={r.on || undefined} onClick={r.flip}>
                    <span className={css.knob} />
                  </button>
                </span>
              )}
              {r.options && (
                <div role="group" aria-label={r.name} className={css.btns}>
                  {r.options.map((o) => <button key={o.name} type="button" className={css.opt} aria-pressed={o.on} onClick={o.go}>{o.name}</button>)}
                </div>
              )}
              {r.buttons && (
                <div className={css.btns}>
                  {r.buttons.map((b) => <button key={b.label} type="button" className={css.btn} data-primary={b.primary || undefined} aria-label={b.aria ?? b.label} disabled={b.disabled} onClick={b.go}>{b.label}</button>)}
                </div>
              )}
              {r.slider && (
                <input type="range" className={css.range} aria-label={r.name} min={r.slider.min ?? 0} max={100} step={5} value={r.slider.value} disabled={r.disabled} onChange={(e) => r.slider!.set(Number(e.target.value))} />
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
