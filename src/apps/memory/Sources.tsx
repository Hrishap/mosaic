"use client";

// Source: design/source/MemSources.dc.html.
import { useRef } from "react";
import { index, sources, type SourceView } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { nav, num, preview } from "./go";
import css from "./Memory.module.css";

const SAMPLES = ["~/Research", "~/Design/References", "~/Documents", "~/Projects", "~/Notes", "~/Pictures/Screenshots", "~/Downloads"];
const DEFAULTS: Partial<Record<string, string[]>> = {
  projects: ["node_modules", ".git internals", ".env files", "virtual environments", "SSH keys", "credential folders"],
  shots: ["password manager captures"],
};

function Row({ x }: { x: SourceView }) {
  const s = useMemory();
  const opener = useRef<HTMLButtonElement>(null);
  const asking = s.ui.confirm?.kind === "remove" && s.ui.confirm.id === x.id;
  const exclusions = x.ex + s.excl.filter((e) => e.src === x.id).length;
  const keep = () => { s.patchUi({ confirm: null }); opener.current?.focus(); };
  const act = (label: string, run: () => void, primary?: boolean) => (
    <Button size={32} variant={primary ? "primary" : "default"} aria-label={`${label} ${x.path}`} onClick={run}>{label}</Button>
  );
  const inspect = () => s.patchUi({ inspect: x.id });
  const filled = Math.round((38 * (x.status === "Scanning files" ? x.scan : x.count ? 100 : 0)) / 100);
  const checked = `${num(Math.round((x.n * x.scan) / 100))} of ${num(x.n)} checked`;

  return (
    <div data-source={x.path} data-status={x.status} className={css.source}>
      <svg width="62" height="48" viewBox="0 0 62 48" aria-hidden="true" className={css.folder}>
        <path d="M0 4H24L30 10H62V48H0Z" />
        <path d={`M0 ${48 - filled}H62V48H0Z`} />
      </svg>
      <div className={css.grow}>
        <div className={css.sourceHead}>
          <strong className={css.sourcePath}>{x.path}</strong>
          <span className={css.status}>{x.status}</span>
        </div>
        <div className={css.soft}>{num(x.count)} items indexed · last scan {x.last} · {exclusions} exclusions</div>
        <div className={css.soft}>{x.types} · {x.ws} workspace{x.gone ? " · drive not connected; its entries are hidden" : !x.perm ? " · not read until you allow it" : ""}</div>
        {x.status === "Scanning files" && (
          <>
            <div role="progressbar" aria-label={`Scanning ${x.path}`} aria-valuenow={x.scan} aria-valuemin={0} aria-valuemax={100} className={css.track}>
              <span className={css.fill} data-scan="" style={{ width: `${x.scan}%` }} />
            </div>
            <div className={`${css.mono} ${css.soft}`}>{checked}</div>
          </>
        )}
        <div className={css.wrap}>
          {!x.perm ? act("Allow access", () => s.grant(x.id), true)
            : x.gone ? act("Check drive", () => useShell.getState().say("Drive not found", "Simulated: connect the ASSETS drive, then scan again. Its entries stay hidden until then.", "amb"), true)
            : !s.deleted && (
              <>
                {x.status === "Index paused" ? act("Resume", () => (s.indexing ? s.resume(x.id) : s.resumeAll()), true) : act("Pause", () => s.pause(x.id))}
                {act("Scan again", () => s.scan(x.id))}
              </>
            )}
          {act("Inspect items", inspect)}
          <Button size={32} aria-label={`Exclusions · ${exclusions} ${x.path}`} onClick={inspect}>Exclusions · {exclusions}</Button>
          {x.perm && act("Revoke permission", () => s.revoke(x.id))}
          <Button size={32} ref={opener} aria-label={`Remove from indexing ${x.path}`} onClick={() => s.patchUi({ confirm: { kind: "remove", id: x.id } })}>Remove from indexing</Button>
        </div>
        {asking && (
          <div role="alertdialog" aria-label="Remove folder from Memory" className={css.confirm} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); keep(); } }}>
            <strong>Remove {x.path} from Memory?</strong>
            <p>{num(x.count)} entries will leave the index. Your original files are not deleted or changed.</p>
            <div className={css.wrap}>
              <Button size={32} variant="amber" onClick={() => s.remove(x.id)}>Remove from index</Button>
              <Button size={32} autoFocus onClick={keep}>Keep it</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function Sources() {
  const s = useMemory();
  const list = sources(s);
  const { path, msg, inspect } = s.ui;
  const adding = s.ui.adding || !list.length;
  const ins = list.find((x) => x.id === inspect);
  const items = ins ? index(s).filter((f) => f.path.startsWith(`${ins.path}/`)) : [];
  const excluded = ins ? [...(DEFAULTS[ins.id] ?? []), ...s.excl.filter((e) => e.src === ins.id).map((e) => e.value)] : [];

  return (
    <div className={css.sources}>
      <div className={css.sourcesMain}>
        <div className={css.page}>
          <div className={css.head}>
            <div className={css.grow}>
              <h2>Indexed sources</h2>
              <p className={css.soft}>Only these folders are read. Removing one deletes its index entries, never your files.</p>
            </div>
            <Button variant="primary" aria-expanded={adding} onClick={() => s.patchUi({ adding: !s.ui.adding, msg: "" })}>Add folder</Button>
          </div>
          {adding && (
            <div className={css.box}>
              <div className={css.wrap}>
                <span className={css.soft}>Sample folders:</span>
                {SAMPLES.filter((p) => !list.some((x) => x.perm && x.path === p)).slice(0, 5).map((p) => (
                  <Button key={p} size={32} className={css.mono} onClick={() => s.add(p)}>{p}</Button>
                ))}
              </div>
              <form className={css.row} onSubmit={(e) => { e.preventDefault(); s.add(path); }}>
                <input type="text" className={css.input} aria-label="Folder path to add" placeholder="~/Projects/another-folder" value={path} onChange={(e) => s.patchUi({ path: e.target.value, msg: "" })} />
                <Button size={32} type="submit">Allow and scan</Button>
              </form>
              <p className={css.soft}>Choosing a folder here grants read access in this demo only. No real files are opened.</p>
            </div>
          )}
          {msg && <div role="alert" className={css.caution}>{msg}</div>}
          {list.map((x) => <Row key={x.id} x={x} />)}
          {!list.length && (
            <div className={css.empty}>
              <h3>No folders selected</h3>
              <p className={css.soft}>Search has nothing to look through. Choose “Add folder” and pick a sample folder to start.</p>
            </div>
          )}
        </div>
      </div>
      {ins && (
        <aside aria-label="Indexed items and exclusions" className={css.aside}>
          <div className={css.between}>
            <h3 className={css.mono}>{ins.path}</h3>
            <Button size={32} onClick={() => s.patchUi({ inspect: null })}>Close</Button>
          </div>
          <p className={css.soft}>{num(ins.count)} items indexed. This demo lists {items.length} sample entries.</p>
          {items.map((f) => (
            <button key={f.id} type="button" className={css.item} onClick={() => preview(f.id)}>
              <strong>{f.name}</strong>
              <span className={`${css.mono} ${css.soft}`}>{f.path}</span>
            </button>
          ))}
          <h3>Excluded here</h3>
          {excluded.map((e) => <div key={e} className={`${css.mono} ${css.excluded}`}>{e}</div>)}
          {!excluded.length && <p className={css.soft}>No exclusions in this folder.</p>}
          <Button size={32} onClick={() => nav("privacy")}>Manage exclusions</Button>
        </aside>
      )}
    </div>
  );
}
