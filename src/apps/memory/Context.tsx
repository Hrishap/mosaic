// Source: design/source/MemContext.dc.html.
import { index, related } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { Collections } from "./Collections";
import { preview } from "./go";
import css from "./Memory.module.css";

function Related() {
  const s = useMemory();
  const snapshot = useShell((sh) => sh.snaps.dev[0]?.name);
  const files = index(s);
  const r = related(s, s.ui.ctx, snapshot) ?? related(s, (files.find((x) => x.id === "apinotes") ?? files[0])?.id ?? "", snapshot);
  if (!r)
    return (
      <div className={css.empty}>
        <h3 className={css.lead}>No context to show</h3>
        <p className={css.soft}>Nothing is indexed. Allow a folder or rebuild the index first.</p>
      </div>
    );
  const nodes = [...r.links.map((l) => ({ id: l.id, name: l.file.name, kept: l.kept, place: false })), ...r.places.map((l) => ({ id: l.id, name: l.name, kept: l.kept, place: true }))];
  const rows = Math.max(1, Math.ceil(nodes.length / 2));
  const top = (i: number) => Math.round(8 + Math.floor(i / 2) * (214 / rows));

  return (
    <div className={css.page}>
      <div className={css.contextHead}>
        <label>
          Context for{" "}
          <select className={css.select} aria-label="Context for file" value={r.me.id} onChange={(e) => s.patchUi({ ctx: e.target.value })}>
            {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <span className={css.soft}>Suggested links. Each shows its reason; keep, correct or remove it.</span>
      </div>
      {/* A picture of the lists below, which carry the same names and states. */}
      <div aria-hidden="true" className={css.graph}>
        <svg width="100%" height="230" viewBox="0 0 996 230" preserveAspectRatio="none">
          {nodes.map((n, i) => <path key={n.id} d={`M498 115L${i % 2 ? 736 : 260} ${top(i) + 15}`} data-place={n.place || undefined} strokeDasharray={n.kept ? undefined : "7 5"} />)}
        </svg>
        {nodes.map((n, i) => <div key={n.id} className={css.node} data-side={i % 2 ? "right" : "left"} data-place={n.place || undefined} style={{ top: top(i) }}>{n.name}</div>)}
        <div className={css.centre}>{r.me.name}</div>
      </div>
      <p className={css.note}>Solid lines: you confirmed them. Dashed: suggested.</p>
      <div className={css.relations}>
        <div>
          <h3>Related files, notes and screenshots</h3>
          {r.links.map((l) => (
            <div key={l.id} data-link={l.file.name} className={css.relation}>
              <div className={css.between}>
                <strong>{l.file.name}</strong>
                <span className={`${css.mono} ${css.soft}`}>{l.kind} · {l.kept ? "confirmed by you" : "suggested"}</span>
              </div>
              <div className={css.soft}>Why: {l.reason}</div>
              <div className={css.wrap}>
                <Button size={32} aria-label={`Inspect ${l.file.name}`} onClick={() => preview(l.file.id)}>Inspect</Button>
                <Button size={32} aria-label={`${l.kept ? "Confirmed" : "Confirm"} link to ${l.file.name}`} onClick={() => s.keepRel(l.id)}>{l.kept ? "Confirmed" : "Confirm"}</Button>
                <Button size={32} aria-label={`Change type of the link to ${l.file.name}`} onClick={() => s.cycleRelKind(l.id, l.kind)}>Change type</Button>
                <Button size={32} aria-label={`Not related: ${l.file.name}`} onClick={() => s.removeRel(l.id)}>Not related</Button>
              </div>
            </div>
          ))}
          {!r.links.length && <p className={css.soft}>No related files found. MOSAIC does not invent links.</p>}
        </div>
        <div>
          <h3>Projects, workspaces and snapshots</h3>
          {r.places.map((p) => (
            <div key={p.id} data-place-row={p.name} className={css.relation}>
              <div className={`${css.mono} ${css.soft}`}>{p.type}</div>
              <strong>{p.name}</strong>
              <div className={css.soft}>Why: {p.reason}</div>
              <div className={css.wrap}>
                <Button size={32} aria-label={`${p.kept ? "Confirmed" : "Confirm"}: ${p.name}`} onClick={() => s.keepRel(p.id)}>{p.kept ? "Confirmed" : "Confirm"}</Button>
                <Button size={32} aria-label={`Not related: ${p.name}`} onClick={() => s.removeRel(p.id)}>Not related</Button>
              </div>
            </div>
          ))}
          {!!r.gone.length && (
            <div className={css.gone}>
              <h3>Removed by you</h3>
              {r.gone.map((g) => (
                <div key={g.id} className={css.between}>
                  <del className={css.soft}>{g.file.name}</del>
                  <Button size={32} aria-label={`Restore ${g.file.name}`} onClick={() => s.restoreRel(g.id)}>Restore</Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const TABS = [["context", "Related context"], ["colls", "Collections"]] as const;

export function Context() {
  const s = useMemory();
  return (
    <div className={css.context}>
      <div role="group" aria-label="Collections and context" className={css.tabs}>
        {TABS.map(([id, name]) => <button key={id} type="button" className={`${css.pick} ${css.mode}`} aria-pressed={s.ui.tab === id} onClick={() => s.patchUi({ tab: id })}>{name}</button>)}
      </div>
      <div className={css.tabBody}>{s.ui.tab === "colls" ? <Collections /> : <Related />}</div>
    </div>
  );
}
