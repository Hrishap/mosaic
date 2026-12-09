import { check, type Mode } from "../../features/modes/engine";
import { formOf, STEPS, summaryOf, type Row } from "../../features/modes/form";
import { previewOf } from "../../features/modes/preview";
import { appName, installed, openTarget, useModes } from "../../features/modes/store";
import { Button } from "../../ui/Button";
import { Preview } from "./Preview";
import { useCtx } from "./ctx";
import css from "./Modes.module.css";

// Source: design/source/ModeEditor.dc.html. Saving stores the configuration; the desktop changes only when it is previewed and applied.
export function Editor() {
  const m = useModes();
  const ctx = useCtx();
  const d = m.draft;
  if (!d) return null;
  const step = m.ui.step, isNew = !m.list.some((x) => x.id === d.id);
  const rows = step < 5 ? formOf(d, step, ctx) : [];
  const set = (k: string, v?: unknown) => m.field(k, v);
  const act = (a: string, v: unknown) => (a === "capture" ? m.capture() : openTarget(a, v));
  return (
    <div className={css.edit}>
      <div className={css.editHead}>
        <div className={css.row}>
          <h2 className={`${css.title} ${css.grow}`}>{isNew ? "New mode" : `Customize ${m.list.find((x) => x.id === d.id)?.name ?? d.name}`}</h2>
          <Button size={32} onClick={() => m.discard()}>Discard</Button>
          <Button size={32} variant="primary" onClick={() => m.save()}>{isNew ? "Create mode" : "Save changes"}</Button>
        </div>
        <nav aria-label="Configuration steps" className={css.steps}>
          {STEPS.map((n, i) => <button key={n} type="button" className={css.stepBtn} aria-current={i === step ? "step" : undefined} onClick={() => m.step(i)}><span className={css.mono}>{i + 1}</span> {n}</button>)}
        </nav>
      </div>
      <div className={css.editBody}>
        <div className={css.form}>
          {rows.map((g) => (
            <section key={g.title} className={css.sec}>
              <h3 className={css.h3}>{g.title}</h3>
              {g.hint && <p className={css.mu}>{g.hint}</p>}
              {g.rows.map((r, i) => <Field key={`${"k" in r ? r.k : r.label}${i}`} r={r} set={set} act={act} />)}
            </section>
          ))}
          {step === 5 && (
            <>
              <h3 className={css.h3}>Review</h3>
              <p className={css.mu}>Saving stores the configuration. Your desktop does not change until you preview and apply it.</p>
              <dl className={css.dl}>{summaryOf(d, ctx).map((r) => <div key={r.k} className={css.dlWide}><dt className={css.mu}>{r.k}</dt><dd>{r.v}</dd></div>)}</dl>
              {check(m, d as Mode) && <p role="alert" className={css.err}>{check(m, d as Mode)}</p>}
            </>
          )}
          <div className={css.row}>
            {step > 0 && <Button onClick={() => m.step(step - 1)}>Back</Button>}
            {step < 5 && <Button onClick={() => m.step(step + 1)}>Next: {STEPS[step + 1]}</Button>}
          </div>
        </div>
        <div className={css.live}>
          <div className={css.between}><h3 className={css.h3}>Live preview</h3><span className={css.mono}>{d.name || "Unnamed mode"}</span></div>
          <div className={css.stage}><Preview pv={previewOf(d, { has: installed, name: appName, layout: d.layout })} /></div>
          <dl className={css.dl}>{summaryOf(d, ctx).slice(0, 6).map((r) => <div key={r.k} className={css.dlRow}><dt className={css.mono}>{r.k}</dt><dd>{r.v}</dd></div>)}</dl>
        </div>
      </div>
    </div>
  );
}

function Field({ r, set, act }: { r: Row; set(k: string, v?: unknown): void; act(a: string, v: unknown): void }) {
  const note = (r.t === "select" || r.t === "seg" || r.t === "layouts") && r.sub ? <p className={css.small}>{r.sub}</p> : null;
  return (
    <div className={css.field}>
      {r.t === "text" && <label className={css.col}><span className={css.strong}>{r.label}</span><input type="text" className={css.input} value={r.value} placeholder={r.ph} onChange={(e) => set(r.k, e.target.value)} /></label>}
      {r.t === "select" && (
        <label className={css.selRow}><span className={css.strong}>{r.label}</span>
          <select className={css.select} value={r.value} onChange={(e) => set(r.k, e.target.value)}>{r.options.map((o) => <option key={String(o.v)} value={o.v}>{o.l}</option>)}</select>
        </label>
      )}
      {r.t === "check" && (
        <button type="button" role="checkbox" aria-checked={r.on} disabled={r.disabled} className={css.chk} onClick={() => set(r.k)}>
          <span aria-hidden="true" className={css.box2} data-on={r.on}>{r.on ? "✓" : ""}</span>
          <span><span className={css.block}>{r.label}</span><span className={css.sub}>{r.sub}</span></span>
        </button>
      )}
      {(r.t === "seg" || r.t === "layouts") && (
        <>
          <div className={css.strong}>{r.label}</div>
          <div role="radiogroup" aria-label={r.label} className={css.segs}>{r.options.map((o) => <button key={String(o.v)} type="button" role="radio" aria-checked={!!o.on} className={css.seg} onClick={() => set(r.k, o.v)}>{o.l}</button>)}</div>
        </>
      )}
      {r.t === "info" && <div className={css.row}><div className={css.grow}><div className={css.strong}>{r.label}</div><div className={css.sub}>{r.sub}</div></div>{r.btn && <Button size={32} onClick={() => act(r.act, r.v)}>{r.btn}</Button>}</div>}
      {note}
      {r.t === "select" && r.link && <Button size={32} className={css.gap} onClick={() => act(r.link!.act, r.link!.v)}>{r.link.btn}</Button>}
    </div>
  );
}
