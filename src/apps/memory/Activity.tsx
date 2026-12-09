"use client";

// Source: design/source/MemActivity.dc.html.
import { summary, visibleActivity, type Activity as Entry } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { Button } from "../../ui/Button";
import css from "./Memory.module.css";

const FILTERS: [string, Entry["op"] | null][] = [["All", null], ["Scans", "Scan"], ["New", "New"], ["Updated", "Updated"], ["Skipped", "Skipped"], ["Unsupported", "Unsupported"], ["Failed", "Failed"], ["Permission errors", "Permission"]];

export function Activity() {
  const s = useMemory();
  const sum = summary(s);
  const all = visibleActivity(s); // never s.act: it still names files Memory may no longer read
  const op = FILTERS.find(([name]) => name === s.ui.filter)?.[1] ?? null;
  const rows = all.filter((a) => !op || a.op === op);
  const scanning = !!sum.scanning.length;
  const percent = s.deleted || !sum.sources.length ? 0 : sum.percent;
  const state = s.demo ? "Stopped: see the notice above"
    : s.deleted ? "No index. Rebuild to start again."
    : scanning ? "Scanning files (simulated)"
    : !s.indexing ? "Paused by you"
    : !sum.sources.length ? "No folder selected"
    : sum.failed ? `Completed, with ${sum.failed} ${sum.failed === 1 ? "file" : "files"} that failed`
    : "Completed";

  return (
    <div className={css.page}>
      <div className={css.head}>
        <div className={css.grow}>
          <h2>Indexing activity</h2>
          <p className={css.soft}>What was read, skipped or refused. Sample log; no files are touched.</p>
        </div>
        <Button variant="primary" onClick={s.indexing ? s.pauseAll : s.resumeAll}>{s.indexing ? "Pause indexing" : "Resume indexing"}</Button>
      </div>
      <div className={css.progress}>
        <div className={css.big}>{scanning ? `${percent}%` : s.deleted ? "0" : !s.indexing ? "Paused" : "Done"}</div>
        <div className={css.grow}>
          <div className={css.lead} role="status">{state}</div>
          <div className={`${css.mono} ${css.soft}`}>
            {scanning ? `${sum.scanning.join(" · ")}${s.indexing ? "" : " · held"}` : `Last successful scan: ${sum.last}${sum.paused.length ? ` · paused: ${sum.paused.join(", ")}` : ""}`}
          </div>
          <div className={css.cells} aria-hidden="true" data-held={!s.indexing || !!s.demo || undefined}>
            {Array.from({ length: 25 }, (_, i) => <span key={i} data-on={i < Math.round(percent / 4) || undefined} />)}
          </div>
        </div>
      </div>
      <div role="group" aria-label="Filter activity" className={css.wrap}>
        {FILTERS.map(([name, o]) => (
          <button key={name} type="button" className={css.pick} aria-pressed={s.ui.filter === name} onClick={() => s.patchUi({ filter: name })}>
            {name} {all.filter((a) => !o || a.op === o).length}
          </button>
        ))}
      </div>
      <table className={css.table}>
        <thead><tr><th>File</th><th>Source path</th><th>Operation</th><th>Time</th><th>Result</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id} data-activity={a.file}>
              <td><strong>{a.file}</strong></td>
              <td className={`${css.mono} ${css.soft}`}>{a.path}</td>
              <td><span className={css.op} data-op={a.op}>{a.op}</span></td>
              <td className={css.mono}>{a.time}</td>
              <td>
                {a.result}
                {a.retry && <Button size={32} className={css.retry} aria-label={`Retry ${a.file}`} onClick={() => s.retry(a.id)}>Retry</Button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className={css.soft}>Nothing in this view.</p>}
    </div>
  );
}
