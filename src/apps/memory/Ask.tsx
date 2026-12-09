// Source: design/source/MemAsk.dc.html. Rule-based sample answers; no model is called.
import { ask } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { usePreferences } from "../../store/preferences";
import { Button } from "../../ui/Button";
import { preview } from "./go";
import css from "./Memory.module.css";
import { Shot } from "./Shot";

const SAMPLES = ["Find everything related to my API v2 migration.", "Show me the notes and documents associated with my thesis.", "Compare the two design screenshots I saved.", "What did my supervisor say about my thesis?"];

export function Ask() {
  const s = useMemory();
  const off = usePreferences((p) => p.ai) === "off";
  const { ask: draft, askQ } = s.ui;
  if (off)
    return (
      <div className={css.askBody}>
        <h3 className={css.lead}>The assistant is off</h3>
        <p className={css.soft}>AI is disabled in your privacy settings. Search still works.</p>
        <div className={css.wrap}>
          <Button onClick={() => usePreferences.getState().set({ ai: "local" })}>Allow on-device assistant</Button>
          <Button onClick={() => s.patchUi({ mode: "find" })}>Use search</Button>
        </div>
      </div>
    );
  const a = askQ ? ask(s, askQ) : null;

  return (
    <div className={css.askBody}>
      <div className={css.wrap}>
        {SAMPLES.map((q) => <button key={q} type="button" className={css.pick} aria-pressed={askQ === q} onClick={() => s.patchUi({ askQ: q, ask: q })}>{q}</button>)}
      </div>
      <form className={css.row} onSubmit={(e) => { e.preventDefault(); if (draft.trim()) s.patchUi({ askQ: draft }); }}>
        <input type="text" className={css.input} aria-label="Question for the memory assistant" placeholder="Ask about your indexed files" value={draft} onChange={(e) => s.patchUi({ ask: e.target.value })} />
        <Button size={32} variant="primary" type="submit">Ask memory</Button>
      </form>
      <div aria-live="polite">
        {a && (
          <div className={css.answer}>
            <div className={`${css.mono} ${css.soft}`}>Question: {askQ} → looked through {a.searched} permitted sample entries → {a.items.length} sources</div>
            <p className={css.answerLead}>{a.lead}</p>
            {a.note && <p className={css.caution}>{a.note}</p>}
            {a.diff && (
              <>
                <div className={css.pair}>
                  {a.shots?.map((kind, i) => (
                    <figure key={kind}>
                      <div><Shot kind={kind} /></div>
                      <figcaption className={css.mono}>[{i + 1}] {a.items[i].name}</figcaption>
                    </figure>
                  ))}
                </div>
                <table className={css.table}>
                  <tbody>
                    {a.diff.map(([k, x, y]) => <tr key={k}><th scope="row">{k}</th><td>{x}</td><td>{y}</td></tr>)}
                  </tbody>
                </table>
              </>
            )}
            {!!a.items.length && <h3>From your indexed files</h3>}
            {a.items.map((i) => (
              <div key={i.id} data-cite={i.name} className={css.cite}>
                <span className={css.citeNo}>{i.n}</span>
                <div className={css.grow}>
                  <div>{i.fact}</div>
                  <blockquote className={css.soft}>{i.excerpt}</blockquote>
                  <div className={css.mono}>Source {i.n}: {i.path}</div>
                </div>
                <div className={css.citeActions}>
                  <Button size={32} aria-label={`Open original ${i.name}`} onClick={() => s.openFile(i.id)}>Open original</Button>
                  <Button size={32} aria-label={`Preview ${i.name}`} onClick={() => preview(i.id)}>Preview</Button>
                </div>
              </div>
            ))}
            <div className={css.knowledge}><strong>General model knowledge: not used.</strong> Everything above comes from the numbered sources. Check the originals before relying on it.</div>
          </div>
        )}
      </div>
    </div>
  );
}
