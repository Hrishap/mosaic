// Source: design/source/MemSearch.dc.html.
import { dayLabel, index, NO_FILTERS, searchMemory, sources, type Filters } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { Button } from "../../ui/Button";
import { Ask } from "./Ask";
import { nav, query } from "./go";
import css from "./Memory.module.css";
import { Excluded, Preview } from "./Preview";

const FILTERS: [keyof Filters, string][] = [["type", "File type"], ["date", "Date modified"], ["source", "Source folder"], ["ws", "Workspace"], ["project", "Project"], ["cat", "Category"]];
const DATES = ["Today", "Yesterday", "This week", "Last week", "This month", "Last month"];
const EXAMPLES = ["Find the API endpoint I changed last week.", "Show me the PDF I opened for my thesis.", "Find screenshots containing a login page.", "Find notes about database replication.", "Show files related to DevPulse.", "What did I save in my Study workspace yesterday?"];

export function Search() {
  const s = useMemory();
  const { mode, q, f, sel, meta } = s.ui;
  const files = index(s);
  const found = searchMemory(s, q, f);
  const paths = new Map(sources(s).map((x) => [x.id, x.path]));
  // The set value stays listed even when nothing permitted has it any more.
  const options = (k: keyof Filters) => {
    const values = k === "date" ? DATES : files.map((r) => (k === "source" ? paths.get(r.src)! : r[k])).filter(Boolean).sort();
    return [...new Set(["Any", ...values, f[k]])];
  };
  const filtered = Object.values(f).some((v) => v !== "Any");

  const empty: [string, string, string, () => void] | null =
    s.demo === "service" || s.demo === "corrupt" ? ["Search is unavailable", "The notice above says what happened and how to fix it. Your files are not affected.", "Open privacy and recovery", () => nav("privacy")]
    : s.deleted ? ["The index is empty", "It was deleted. Rebuild it to search file contents again.", "Rebuild index", s.rebuild]
    : !files.length ? ["Nothing to search yet", "No folder is allowed and indexed. Add one, or wait for the scan to finish.", "Choose folders", () => nav("sources")]
    : !found.idle && !found.results.length ? ["No results", "Nothing permitted matches all of that. Use fewer words, set filters to Any, or check that the folder is indexed and not excluded.", filtered ? "Clear filters" : "Check sources", () => (filtered ? s.patchUi({ f: NO_FILTERS }) : nav("sources"))]
    : null;
  const current = found.results.find((r) => r.id === sel) ?? found.results[0];
  const n = found.results.length;

  return (
    <div className={css.search}>
      <div className={css.searchHead}>
        <div className={css.modeRow}>
          <div role="group" aria-label="Memory search mode">
            <button type="button" className={`${css.pick} ${css.mode}`} aria-pressed={mode === "find"} onClick={() => s.patchUi({ mode: "find" })}>Search</button>
            <button type="button" className={`${css.pick} ${css.mode}`} aria-pressed={mode === "ask"} onClick={() => s.patchUi({ mode: "ask" })}>Ask</button>
          </div>
          {mode === "find" ? (
            <>
              <input type="text" className={`${css.input} ${css.ask}`} aria-label="Describe what you are looking for" placeholder="Describe it in your own words" value={q} onChange={(e) => s.patchUi({ q: e.target.value, sel: null, meta: false })} />
              <Button size={46} onClick={() => s.patchUi({ q: "", sel: null, f: NO_FILTERS })}>Clear</Button>
            </>
          ) : <div className={`${css.grow} ${css.soft}`}>Answers quote your indexed files and list every source. A rule-based sample, not a language model.</div>}
        </div>
        {mode === "find" && (
          <div role="group" aria-label="Filters" className={css.filters}>
            {FILTERS.map(([k, name]) => (
              <label key={k}>
                {name}
                <select className={css.select} data-set={f[k] !== "Any" || undefined} value={f[k]} onChange={(e) => s.patchUi({ f: { ...f, [k]: e.target.value }, sel: null })}>
                  {options(k).map((o) => <option key={o}>{o}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>
      {mode === "ask" ? <Ask /> : (
        <div className={css.searchBody}>
          <div className={css.results}>
            <div role="status">{s.excl.some((e) => e.id === s.ui.undo) && <Excluded id={s.ui.undo!} />}</div>
            <div role="status">
              <strong>{empty ? "" : found.idle ? `Searches ${files.length} sample entries from folders you allowed` : `${n} ${n === 1 ? "result" : "results"} · from permitted folders only`}</strong>
            </div>
            {!empty && !!found.read.length && (
              <div className={css.wrap}>
                <span className={css.soft}>Read as</span>
                {found.read.map((c) => <span key={c} className={`${css.mono} ${css.chip}`}>{c}</span>)}
              </div>
            )}
            {!empty && found.idle && (
              <div className={css.examples}>
                <p className={css.soft}>Try one of these</p>
                {EXAMPLES.map((e) => <button key={e} type="button" onClick={() => query(e)}>{e}</button>)}
              </div>
            )}
            {!empty && found.results.map((r) => (
              <button key={r.id} type="button" className={css.result} data-result={r.name} aria-pressed={r === current} onClick={() => s.patchUi({ sel: r.id, meta: false })}>
                <span className={css.resultHead}>
                  <strong>{r.name}</strong>
                  <span className={css.level} data-level={r.level}>{r.level}</span>
                </span>
                <span className={`${css.mono} ${css.line}`}>{r.path}</span>
                <span className={css.line}>{r.excerpt}</span>
                <span className={css.line}>{r.type} · changed {dayLabel(r.day)} · {r.srcPath} · {r.ws}{r.why[0] ? ` — ${r.why[0]}` : ""}</span>
              </button>
            ))}
            {empty && (
              <div className={css.empty}>
                <h3 className={css.lead}>{empty[0]}</h3>
                <p className={css.soft}>{empty[1]}</p>
                <Button onClick={empty[3]}>{empty[2]}</Button>
              </div>
            )}
          </div>
          {!empty && current && (
            <div role="region" aria-label="Preview" className={css.previewPane}>
              <Preview id={current.id} hit={current} meta={meta} onMeta={(show) => s.patchUi({ meta: show })} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
